/**
 * Cria a empresa de demonstração "Nexora Tecnologia" com a base sintética de RH.
 * SOMENTE homologação/desenvolvimento: dados fictícios não entram em produção.
 *
 *   DATABASE_OWNER_URL=... node dist/cli/import-demo-rh.js --env staging [--reset] [--admin-email voce@empresa]
 *
 * As senhas das pessoas de demonstração são geradas na hora e exibidas UMA vez no terminal.
 */
import { createDatabase } from "@sci/db";
import { parseArgs } from "node:util";
import { importNexoraDemo } from "../demo/import-nexora.js";

const { values } = parseArgs({
  options: {
    env: { type: "string" },
    reset: { type: "boolean", default: false },
    "admin-email": { type: "string" },
  },
});
const url = process.env.DATABASE_OWNER_URL;
if (!url || !values.env) {
  console.error(
    "uso: DATABASE_OWNER_URL=... import-demo-rh --env <staging|development> [--reset] [--admin-email E]",
  );
  process.exit(1);
}
if (!["staging", "development"].includes(values.env)) {
  console.error(
    "recusado: a base demonstrativa é fictícia e só pode ser usada em homologação ou desenvolvimento",
  );
  process.exit(1);
}
const db = createDatabase(url, { max: 2 });
try {
  const r = await importNexoraDemo(db, {
    reset: values.reset,
    extraAdminEmail: values["admin-email"] ?? null,
  });
  console.warn(`\nEmpresa de demonstração criada (tenant ${r.tenantId})`);
  console.warn(
    `  ${r.departments} departamentos · ${r.positions} cargos · ${r.employees} colaboradores · ${r.tasks} tarefas`,
  );
  console.warn(
    `  ${r.competencies} competências · ${r.behavioralProfiles} perfis DISC · ${r.plans} PDIs (${r.planActions} ações) · ` +
      `${r.feedbacks} feedbacks · ${r.trainings} treinamentos · ${r.reviews} avaliações · ${r.ninebox} na 9Box · ${r.goals} metas`,
  );
  if (r.notes.length) {
    console.warn("\nTratamentos aplicados à base:");
    for (const n of r.notes) console.warn(`  - ${n}`);
  }
  if (values["admin-email"]) console.warn(`  ${values["admin-email"]} entrou como administrador da Nexora`);
  console.warn("\nLogins da apresentação (anote agora; as senhas não ficam salvas em lugar nenhum):");
  for (const l of r.logins) console.warn(`  ${l.label.padEnd(42)} ${l.email}  senha: ${l.password}`);
  console.warn(`\nAguardando as próximas etapas do RH: ${r.pendingSheets.join(", ")}`);
} finally {
  await db.close();
}
