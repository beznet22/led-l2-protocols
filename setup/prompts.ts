// Zero-dependency line prompts (node:readline). Works interactively in a
// console and with piped stdin in tests.
import { createInterface } from "node:readline";

export class Prompter {
  private rl: ReturnType<typeof createInterface>;
  private buffered: string[] = [];
  private waiter: ((line: string) => void) | null = null;
  private closed = false;

  constructor() {
    this.rl = createInterface({ input: process.stdin, terminal: !!process.stdin.isTTY });
    this.rl.on("line", (line) => {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w(line);
      } else {
        this.buffered.push(line);
      }
    });
    this.rl.on("close", () => {
      this.closed = true;
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w("");
      }
    });
  }

  get isTTY(): boolean {
    return !!process.stdin.isTTY;
  }

  async ask(question: string): Promise<string> {
    process.stdout.write(question);
    const hit = this.buffered.shift();
    if (hit !== undefined) return hit;
    if (this.closed) return "";
    return await new Promise<string>((resolve) => {
      this.waiter = resolve;
    });
  }

  /** ask_yn parity: empty answer -> default; y/yes -> true. */
  async askYn(question: string, def: "y" | "n" = "n"): Promise<boolean> {
    const ans = (await this.ask(`${question} [${def}] `)).trim().toLowerCase();
    const v = ans === "" ? def : ans;
    return v === "y" || v === "yes";
  }

  close(): void {
    this.rl.close();
  }
}
