import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let tenant = "";
let admin = "";
let analyst = "";
let analystId = "";

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Tempo Co",
      slug: "tempo-co",
      admin: { name: "Ana", email: "ana@tempo.com", password: "senha-da-ana-segura" },
    })
  ).json().id;
  admin = await login(ctx, "ana@tempo.com", "senha-da-ana-segura");
  const a = client(ctx, admin, tenant);
  const roles = (await a.get("/roles")).json();
  analystId = (
    await a.post("/members", {
      name: "Ivo Analista",
      email: "ivo@tempo.com",
      password: "senha-do-ivo-segura",
      roleId: roles.find((r: { systemKey: string }) => r.systemKey === "analyst").id,
    })
  ).json().userId;
  analyst = await login(ctx, "ivo@tempo.com", "senha-do-ivo-segura");
});
afterAll(async () => ctx.close());

describe("cronômetro das tarefas", () => {
  it("inicia, troca de tarefa (um por pessoa), pausa e soma o tempo", async () => {
    const a = client(ctx, admin, tenant);
    const t1 = (await a.post("/tasks", { title: "Tarefa um", priority: "medium" })).json();
    const t2 = (await a.post("/tasks", { title: "Tarefa dois", priority: "low" })).json();
    expect(t1).toMatchObject({ trackedSeconds: 0, runningSince: null });

    const s1 = await a.post(`/tasks/${t1.id}/timer/start`);
    expect(s1.statusCode).toBe(200);
    expect(s1.json().runningSince).not.toBeNull();
    expect(s1.json().status).toBe("in_progress"); // começou a trabalhar
    expect((await a.get("/tasks/timer")).json()).toMatchObject({ taskId: t1.id, taskTitle: "Tarefa um" });

    // iniciar outra tarefa para a anterior
    await a.post(`/tasks/${t2.id}/timer/start`);
    const list = (await a.get("/tasks")).json() as { id: string; runningSince: string | null }[];
    expect(list.find((x) => x.id === t1.id)!.runningSince).toBeNull();
    expect(list.find((x) => x.id === t2.id)!.runningSince).not.toBeNull();

    const stop = await a.post(`/tasks/${t2.id}/timer/stop`);
    expect(stop.json().runningSince).toBeNull();
    expect((await a.post(`/tasks/${t2.id}/timer/stop`)).statusCode).toBe(400);
    expect((await a.get("/tasks/timer")).json()).toBeNull();
  });

  it("concluir a tarefa para o cronômetro e impede reiniciar", async () => {
    const a = client(ctx, admin, tenant);
    const t = (await a.post("/tasks", { title: "Fechar relatório", priority: "high" })).json();
    await a.post(`/tasks/${t.id}/timer/start`);
    const done = (await a.patch(`/tasks/${t.id}`, { status: "done" })).json();
    expect(done.runningSince).toBeNull();
    expect((await a.get("/tasks/timer")).json()).toBeNull();
    expect((await a.post(`/tasks/${t.id}/timer/start`)).statusCode).toBe(400);
  });

  it("quem não gerencia tarefas só marca tempo nas próprias", async () => {
    const a = client(ctx, admin, tenant);
    const minha = (
      await a.post("/tasks", { title: "Do Ivo", priority: "low", ownerUserId: analystId })
    ).json();
    const alheia = (await a.post("/tasks", { title: "Da Ana", priority: "low" })).json();
    const i = client(ctx, analyst, tenant);
    expect((await i.post(`/tasks/${alheia.id}/timer/start`)).statusCode).toBe(403);
    expect((await i.post(`/tasks/${minha.id}/timer/start`)).statusCode).toBe(200);
    expect((await i.post(`/tasks/${minha.id}/timer/stop`)).statusCode).toBe(200);
    // o cronômetro é de cada pessoa: a Ana não vê o do Ivo como dela
    expect((await a.get("/tasks/timer")).json()).toBeNull();
  });
});
