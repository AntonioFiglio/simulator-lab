import { expireScreenshots } from "./artifacts";

expireScreenshots()
  .then((n) => console.log("Capturas expiradas removidas", n))
  .catch(() => {
    console.error(
      "Falha ao limpar capturas. Confira o volume e a configuração de retenção.",
    );
    process.exitCode = 1;
  });
