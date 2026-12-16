// Images et son fabriqués sur place : rien à télécharger, et aucun jeu réel.

/** Paysage inventé : ciel dégradé, soleil et trois collines. */
export function landscape(hue: number, width: number, height: number): Blob {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const c = canvas.getContext("2d")!;
  const sky = c.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, `hsl(${hue} 65% 30%)`);
  sky.addColorStop(1, `hsl(${hue + 50} 65% 70%)`);
  c.fillStyle = sky;
  c.fillRect(0, 0, width, height);
  c.fillStyle = `hsl(${hue + 50} 95% 82%)`;
  c.beginPath();
  c.arc(width * 0.66, height * 0.3, Math.min(width, height) * 0.14, 0, 7);
  c.fill();
  for (let n = 0; n < 3; n++) {
    c.fillStyle = `hsl(${hue + 190} 50% ${30 - n * 9}%)`;
    c.beginPath();
    c.moveTo(0, height);
    for (let x = 0; x <= width; x += 2) c.lineTo(x, height * (0.55 + n * 0.13) + Math.sin((x / width) * (7 - n * 1.4) + hue + n * 2) * height * (0.075 - n * 0.013));
    c.lineTo(width, height);
    c.fill();
  }
  const bytes = atob(canvas.toDataURL("image/png").split(",")[1]!);
  return new Blob([Uint8Array.from(bytes, (x) => x.charCodeAt(0))], { type: "image/png" });
}

/** Petite mélodie au format WAV. */
export function melody(): Blob {
  const notes = [392, 494, 587, 784, 659, 587, 494, 392];
  const [rate, each] = [22050, 6600];
  const out = new DataView(new ArrayBuffer(44 + notes.length * each * 2));
  const text = (at: number, s: string) => [...s].forEach((x, i) => out.setUint8(at + i, x.charCodeAt(0)));
  text(0, "RIFF");
  out.setUint32(4, out.byteLength - 8, true);
  text(8, "WAVEfmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, "data");
  out.setUint32(40, out.byteLength - 44, true);
  notes.forEach((hz, n) => {
    for (let i = 0; i < each; i++) out.setInt16(44 + (n * each + i) * 2, 9000 * Math.exp((-4 * i) / each) * Math.sin((2 * Math.PI * hz * i) / rate), true);
  });
  return new Blob([out], { type: "audio/wav" });
}
