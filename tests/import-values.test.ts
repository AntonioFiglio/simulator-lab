import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { normalize, numberValue, parseFile } from "../packages/ingestion";

const mapping = {
  customer_id: "customer_id",
  order_id: "order_id",
  purchased_at: "purchased_at",
  product: "product_name",
  category: "category",
  quantity: "quantity",
  unit_price: "unit_price",
};
const row = {
  customer_id: "001",
  order_id: "023",
  purchased_at: "2026-01-31",
  product_name: "Exemplo",
  category: "Bem-estar",
  quantity: "1",
  unit_price: "49.90",
};
const locales = ["pt-BR", "en-US"] as const;

for (const ext of ["csv", "xlsx", "xml"]) {
  test(`${ext}: sample prices and quantities are identical across locales`, async () => {
    const name = `historico.${ext}`;
    const rows = await parseFile(await readFile(`apps/web/public/examples/${name}`), name);
    for (const locale of locales) {
      const d = normalize(rows, mapping, locale, "test", name);
      assert.deepEqual(d.purchases.map(p => p.unitPrice), [49.9, 39.9, 250]);
      assert.deepEqual(d.purchases.map(p => p.quantity), [1, 2, 1]);
      assert.equal(d.importFormatVersion, 2);
    }
  });
}

test("native XLSX decimals survive the preview JSON round trip without regional parsing", async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Prices");
  sheet.addRow(Object.keys(row));
  sheet.addRow(Object.values({ ...row, quantity: 1.234, unit_price: 19.99 }));
  sheet.addRow(Object.values({ ...row, customer_id: "1", order_id: 24, quantity: 2, unit_price: 0 }));
  const bytes = await book.xlsx.writeBuffer();
  const rows = JSON.parse(JSON.stringify(await parseFile(Buffer.from(bytes), "prices.xlsx")));
  for (const locale of locales) {
    const d = normalize(rows, mapping, locale, "test", "prices.xlsx");
    assert.equal(d.purchases[0].unitPrice, 19.99);
    assert.equal(d.purchases[0].quantity, 1.234);
    assert.equal(d.purchases[1].unitPrice, 0);
    assert.notEqual(d.purchases[0].customerId, d.purchases[1].customerId);
    assert.equal(d.purchases[0].customerId, normalize([row], mapping, "en-US", "test", "plain").purchases[0].customerId);
  }
});

test("only valid thousands groups and decimal separators can be interpreted", () => {
  for (const locale of locales) {
    for (const s of ["R$ 1.234,56", "$1,234.56", "1234.56", "1234,56"]) {
      assert.equal(numberValue(s, locale), 1234.56);
    }
    for (const s of ["1.2.3", "12,34,00", "8..00", "1,2.34", "1 2", "2$5", "1e4", "12."]) {
      assert.ok(Number.isNaN(numberValue(s, locale)), `malformed value: ${s}`);
    }
  }
});

for (const field of ["unit_price", "quantity"]) {
  test(`${field}: ambiguous separators after the first eight records need explicit review`, () => {
    const rows = Array.from({length: 9}, (_, i) => ({
      ...row,
      order_id: String(i),
      [field]: i === 8 ? "1.234" : "10",
    }));
    for (const locale of locales) {
      assert.throws(() => normalize(rows, mapping, locale, "test", "file"), /Números ambíguos.*10/);
      const d = normalize(rows, mapping, locale, "test", "file", true);
      const p = d.purchases[8];
      assert.equal(field === "quantity" ? p.quantity : p.unitPrice, locale === "pt-BR" ? 1234 : 1.234);
    }
  });
}

test("different decimal styles deduplicate by normalized value, malformed rows stay rejected", () => {
  const d = normalize(
    [row, {...row, unit_price:"49,90"}, {...row, quantity:"1..0"}, {...row, customer_id:"", order_id:"800"}],
    mapping, "pt-BR", "test", "file",
  );
  assert.equal(d.quality.rejected, 1);
  assert.equal(d.quality.duplicates, 1);
  assert.equal(d.quality.unidentified, 1);
  assert.equal(d.quality.accepted, 2);
  assert.ok(!JSON.stringify(d.quality).includes("1..0"));
});

test("local dates, missing optional columns and invalid rows stay distinguishable", () => {
  const minimal = {
    order_id: "order_id", purchased_at:"purchased_at", product:"product_name",
    quantity:"quantity", unit_price:"unit_price",
  };
  for (const locale of locales) {
    const local = locale === "pt-BR" ? "31/01/2026" : "01/31/2026";
    const d = normalize(
      [{...row, purchased_at:local}, {...row, purchased_at:"2026-02-29"}],
      minimal, locale, "test", "file",
    );
    assert.equal(d.quality.accepted, 1);
    assert.equal(d.purchases[0].purchasedAt, "2026-01-31");
    assert.equal(d.purchases[0].customerId, undefined);
    assert.equal(d.purchases[0].category, undefined);
    assert.match(d.quality.issues[0], /Linha 3: data inválida/);
  }
});
