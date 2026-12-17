import { test as base, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const binary = new URL("../../backend/out/deckdropd", import.meta.url).pathname;

/** Un faux Deck : le vrai binaire, avec un dossier personnel temporaire. */
export class Deck {
  readonly root = mkdtempSync(join(tmpdir(), "deckdrop-"));
  readonly home = join(this.root, "deck");
  readonly events: { event: string; data: any }[] = [];
  /** Joue le rôle du panneau du plugin. */
  onEvent?: (e: { event: string; data: any }) => void;
  private child!: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  constructor(readonly port: number) {
    for (const d of ["Downloads", "Desktop", ".local/share/Steam/steamapps", "Emulation/roms", "Downloads/Captures d'écran & co"]) {
      mkdirSync(join(this.home, d), { recursive: true });
    }
    const steam = join(this.home, ".local/share/Steam");
    mkdirSync(join(steam, "steamapps/common/Jeu Test/data"), { recursive: true });
    mkdirSync(join(steam, "steamapps/compatdata/4242"), { recursive: true });
    mkdirSync(join(steam, "appcache/librarycache/4242/abcdef"), { recursive: true });
    mkdirSync(join(this.home, "Jeux/Perso"), { recursive: true });
    writeFileSync(join(this.home, "Jeux/Perso/lancer.sh"), "#!/bin/sh\n");
    writeFileSync(join(this.home, "Jeux/Perso/niveaux.pak"), Buffer.alloc(2 * 1024 * 1024));
    mkdirSync(join(steam, "userdata/77/config"), { recursive: true });
    writeFileSync(
      join(steam, "steamapps/appmanifest_4242.acf"),
      '"AppState"\n{\n\t"appid"\t\t"4242"\n\t"name"\t\t"Jeu \\"Test\\""\n\t"installdir"\t\t"Jeu Test"\n\t"SizeOnDisk"\t\t"536870912"\n}\n',
    );
    writeFileSync(join(steam, "steamapps/appmanifest_1493710.acf"), '"AppState" { "appid" "1493710" "name" "Proton Experimental" "installdir" "Proton" }');
    writeFileSync(join(steam, "steamapps/common/Jeu Test/jeu.exe"), "MZ");
    writeFileSync(join(steam, "appcache/librarycache/4242/abcdef/library_600x900.jpg"), readFileSync(new URL("../../web/public/icon-192.png", import.meta.url)));
    writeFileSync(join(steam, `appcache/librarycache/4242/${"ab".repeat(20)}.jpg`), readFileSync(new URL("../../web/public/icon-192.png", import.meta.url)));
    writeFileSync(
      join(steam, "userdata/77/config/shortcuts.vdf"),
      Buffer.concat([
        Buffer.from("\0shortcuts\0\0\x30\0\x02appid\0"), Buffer.from([1, 2, 3, 200]),
        Buffer.from(`\x01AppName\0Raccourci\0\x01Exe\0"${this.home}/Jeux/Perso/lancer.sh"\0\x01StartDir\0"${this.home}/Jeux/Perso/"\0\x08\x08\x08`),
      ]),
    );
    writeFileSync(join(this.home, "Downloads", "notes.txt"), "bonjour");
    writeFileSync(join(this.home, "Downloads", "film.mkv"), Buffer.alloc(3_500_000));
    writeFileSync(join(this.home, "Downloads", "sauvegarde.zip"), Buffer.alloc(120_000));
    writeFileSync(join(this.home, "Downloads", ".cache-cachée"), "x");
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start() {
    this.child = spawn(binary, ["-settings", join(this.root, "reglages"), "-home", this.home], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, DECKDROP_SANS_MAJ: "1" } });
    const ready = new Promise<void>((resolve) => {
      createInterface({ input: this.child.stdout! }).on("line", (line) => {
        const m = JSON.parse(line);
        if (m.event === "ready") resolve();
        if (m.event) {
          this.events.push(m);
          return this.onEvent?.(m);
        }
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p?.reject(new Error(m.error)) : p?.resolve(m.result);
      });
    });
    await ready;
    await this.call("set_port", { port: this.port });
    const status = await this.call("set_enabled", { enabled: true });
    expect(status.running, status.error).toBe(true);
    return status;
  }

  call(method: string, params: object = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin!.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }

  /** Coupure brutale, comme une batterie vide. */
  async kill() {
    const exit = new Promise((r) => this.child.once("exit", r));
    this.child.kill("SIGKILL");
    await exit;
  }

  async cleanup() {
    await this.kill();
    rmSync(this.root, { recursive: true, force: true });
  }
}

export const test = base.extend<{ deck: Deck }>({
  deck: async ({}, use, info) => {
    const deck = new Deck(18800 + info.parallelIndex);
    await deck.start();
    await use(deck);
    await deck.cleanup();
  },
});

export { expect };
