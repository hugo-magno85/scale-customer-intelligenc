import { z } from "zod";

export const Id = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\w.:-]+$/, "identificador inválido");
export const DateOnly = z.iso.date().describe("Data no formato AAAA-MM-DD");
export const Limit = (def = 20, max = 100) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(def)
    .describe(`Quantidade máxima de resultados (padrão ${def}, máximo ${max})`);
export const Reais = z
  .number()
  .min(0)
  .max(1_000_000_000)
  .describe("Valor em reais (ex.: 1500.50). Convertido para centavos internamente.");
export const Text = (max: number) => z.string().trim().min(1).max(max);
