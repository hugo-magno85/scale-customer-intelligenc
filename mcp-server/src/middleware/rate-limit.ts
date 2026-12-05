/** Limite simples por chave (usuário/token) em janela deslizante de 1 minuto. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly perMinute: number,
    private readonly now = () => Date.now(),
  ) {}
  allow(key: string): boolean {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (list.length >= this.perMinute) {
      this.hits.set(key, list);
      return false;
    }
    list.push(t);
    this.hits.set(key, list);
    return true;
  }
}
