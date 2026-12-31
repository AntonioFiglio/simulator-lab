import { z } from "zod";

export const kinds = {
  physical: "Produto físico",
  digital: "Produto digital",
  service: "Serviço",
  subscription: "Assinatura",
  project: "Projeto ou ideia",
  campaign: "Campanha",
  journey: "Jornada digital",
  business: "Modelo de negócio",
} as const;

export const periods = {
  unit: "Por unidade",
  month: "Mensal",
  year: "Anual",
  unknown: "Não informado",
} as const;
export const needs = {
  required: "Obrigatório",
  preferred: "Desejável",
  forbidden: "Impeditivo",
  ignore: "Indiferente",
} as const;
export const answers = {
  yes: "Sim",
  no: "Não",
  unknown: "Desconhecido",
} as const;
export const bases = {
  observed: "Observado",
  declared: "Declarado",
  assumption: "Hipotético",
} as const;

export function normalized(text: string) {
  return text
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("pt-BR");
}

function keys<T extends Record<string, string>>(map: T) {
  return z.enum(Object.keys(map) as Array<keyof T & string>);
}

const name = z.string().trim().min(1).max(100);
const amount = z
  .number()
  .min(0)
  .max(1e9)
  .refine(
    (n) => Math.round(n * 100) / 100 === n,
    "Use até duas casas decimais.",
  )
  .nullable();

const variantSchema = z
  .object({
    name,
    description: z.string().trim().max(2000),
    audience: z.string().trim().max(300),
    benefits: z.array(z.string().trim().max(400)).max(20),
    price: amount,
    period: keys(periods),
    answers: z.array(keys(answers)).max(12),
  })
  .strict();

const profileSchema = z
  .object({
    name,
    context: z.string().trim().max(500),
    basis: keys(bases),
    source: z.string().trim().max(300),
    weight: z.number().min(0.000001).max(1e6),
    budget: amount,
    period: keys(periods),
    needs: z.array(keys(needs)).max(12),
    referencePrice: amount.optional(),
    referenceCategory: name.optional(),
  })
  .strict();

export const studySchema = z
  .object({
    question: z.string().trim().min(1).max(400),
    kind: keys(kinds),
    category: z.string().trim().max(100).optional(),
    criteria: z.array(name).min(1).max(12),
    variants: z.array(variantSchema).min(2).max(3),
    profiles: z.array(profileSchema).min(1).max(12),
  })
  .strict()
  .superRefine((s, ctx) => {
    function invalid(path: (string | number)[], message: string) {
      ctx.addIssue({ code: "custom", path, message });
    }
    for (const field of ["criteria", "variants", "profiles"] as const) {
      const tags = s[field].map((item) =>
        normalized(typeof item === "string" ? item : item.name),
      );
      if (new Set(tags).size !== tags.length)
        invalid([field], "Use nomes diferentes para comparar sem ambiguidade.");
    }
    s.variants.forEach((v, i) => {
      if (v.answers.length !== s.criteria.length)
        invalid(
          ["variants", i, "answers"],
          "Informe uma resposta por critério.",
        );
    });
    s.profiles.forEach((p, i) => {
      if (p.needs.length !== s.criteria.length)
        invalid(
          ["profiles", i, "needs"],
          "Defina uma necessidade por critério.",
        );
      if (p.basis !== "assumption" && !p.source)
        invalid(
          ["profiles", i, "source"],
          "Identifique a fonte dos dados observados ou declarados.",
        );
      if (
        p.referencePrice != null &&
        p.referenceCategory &&
        normalized(p.referenceCategory) !== normalized(s.category ?? "")
      )
        invalid(
          ["profiles", i, "referenceCategory"],
          "A referência é de outra categoria. Atualize os perfis.",
        );
    });
  });

export type StudyInput = z.infer<typeof studySchema>;
export type StudyProfile = StudyInput["profiles"][number];
export type StudyVariant = StudyInput["variants"][number];

export function hasBookingContrast(input: StudyInput) {
  if (input.profiles.length !== 3 || input.variants.length !== 2) return false;
  const index = input.criteria
    .map(normalized)
    .indexOf(normalized("Orientação inicial"));
  const [a, b] = input.variants.map((variant) => variant.answers[index]);
  return (a === "yes" && b === "no") || (a === "no" && b === "yes");
}

export const exampleStudy: StudyInput = {
  question: "Qual plano de agenda atende melhor a cada equipe de serviços?",
  kind: "subscription",
  category: "Agendamento",
  criteria: [
    "Três acessos simultâneos",
    "Exportação de reservas",
    "Orientação inicial",
  ],
  variants: [
    {
      name: "A · Essencial",
      description: "Agenda individual com configuração guiada.",
      audience: "Profissionais autônomos",
      benefits: ["Guia inicial"],
      price: 99,
      period: "month",
      answers: ["no", "no", "yes"],
    },
    {
      name: "B · Equipe",
      description: "Agenda compartilhada com exportação, sem tutorial.",
      audience: "Equipes de atendimento",
      benefits: ["Cinco acessos", "Exportação CSV"],
      price: 139,
      period: "month",
      answers: ["yes", "yes", "no"],
    },
  ],
  profiles: [
    {
      name: "Iniciante",
      context: "Precisa de orientação para abrir a agenda.",
      basis: "assumption",
      source: "Exemplo fictício",
      weight: 1,
      budget: 120,
      period: "month",
      needs: ["ignore", "ignore", "required"],
    },
    {
      name: "Equipe digital",
      context: "Três atendentes compartilham a agenda.",
      basis: "assumption",
      source: "Exemplo fictício",
      weight: 1,
      budget: 150,
      period: "month",
      needs: ["required", "preferred", "ignore"],
    },
    {
      name: "Migrante",
      context: "Precisa levar dados para um sistema de relatórios.",
      basis: "assumption",
      source: "Exemplo fictício",
      weight: 1,
      budget: 150,
      period: "month",
      needs: ["ignore", "required", "preferred"],
    },
  ],
};

// Hold service, price, task and device fixed. Only step-by-step guidance changes.
export const onboardingStudy: StudyInput = {
  question: "Orientar a próxima etapa ajuda a concluir a primeira reserva?",
  kind: "journey",
  category: "Agendamento",
  criteria: ["Orientação inicial"],
  variants: ["A · Atual", "B · Com guia"].map((name, i) => ({
    name,
    description: i
      ? "Mostra qual etapa vem a seguir."
      : "Cadastro atual, sem instruções por etapa.",
    audience: "Novas equipes de serviços",
    benefits: [],
    price: 99,
    period: "month",
    answers: [i ? "yes" : "no"],
  })),
  profiles: [
    {
      name: "Iniciante",
      context: "Configura uma agenda comercial pela primeira vez.",
      need: "required",
    },
    {
      name: "Equipe digital",
      context: "Já trabalha com outro calendário.",
      need: "ignore",
    },
    {
      name: "Migrante",
      context: "Conhece agendas, mas precisa aprender a nova sequência.",
      need: "preferred",
    },
  ].map(({ name, context, need }) => ({
    name,
    context,
    basis: "assumption",
    source: "Hipótese do piloto a validar",
    weight: 1,
    budget: 120,
    period: "month",
    needs: [need as StudyProfile["needs"][number]],
  })),
};
