/**
 * foundry.utils.Color for the WoDX stand-in: a colour kept as one 24-bit number (0xRRGGBB), as Foundry's documented
 * Color is, so it can be passed wherever a number colour goes. Written for WoDX from Foundry's documented API; no Foundry
 * source was used.
 */
const clamp01 = v => Math.min(1, Math.max(0, Number(v) || 0));

export class Color extends Number {
  /** A colour from a number, "#rrggbb" / "#rgb" text, [r, g, b] in 0..1, or another Color. Unreadable input gives NaN. */
  static from(color) {
    if ( color instanceof Color ) return color;
    if ( color === null || color === undefined ) return new this(NaN);
    if ( typeof color === "string" ) return this.fromString(color);
    if ( Array.isArray(color) ) return this.fromRGB(color);
    if ( typeof color === "number" || color instanceof Number ) return new this(Number(color));
    return new this(NaN);
  }
  static fromString(text) {
    let t = String(text).trim().replace(/^#/, "").replace(/^0x/i, "");
    if ( /^[0-9a-f]{3}$/i.test(t) ) t = t.split("").map(c => c + c).join("");
    return new this(/^[0-9a-f]{6}$/i.test(t) ? parseInt(t, 16) : NaN);
  }
  /** From [r, g, b], each in 0..1. */
  static fromRGB([r, g, b]) {
    return new this((Math.round(clamp01(r) * 255) << 16) + (Math.round(clamp01(g) * 255) << 8) + Math.round(clamp01(b) * 255));
  }
  static fromRGBvalues(r, g, b) { return this.fromRGB([r, g, b]); }
  /** From [h, s, v], each in 0..1. */
  static fromHSV([h, s, v]) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const rgb = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
    return this.fromRGB(rgb);
  }

  get valid() { const n = this.valueOf(); return Number.isInteger(n) && n >= 0 && n <= 0xffffff; }
  get r() { return ((this.valueOf() >> 16) & 0xff) / 255; }
  get g() { return ((this.valueOf() >> 8) & 0xff) / 255; }
  get b() { return (this.valueOf() & 0xff) / 255; }
  /** [r, g, b], each in 0..1. */
  get rgb() { return [this.r, this.g, this.b]; }
  /** "#rrggbb", or "" for a colour that is not valid. */
  get css() { return this.valid ? `#${this.valueOf().toString(16).padStart(6, "0")}` : ""; }
  toString(radix) { return radix ? this.valueOf().toString(radix) : this.css; }
  toJSON() { return this.css; }
  toRGBA(alpha = 1) { return `rgba(${Math.round(this.r * 255)}, ${Math.round(this.g * 255)}, ${Math.round(this.b * 255)}, ${alpha})`; }
  equals(other) { return this.valueOf() === Color.from(other).valueOf(); }

  /** A colour between this one and another, by a share of the way (0 this, 1 the other). */
  mix(other, weight = 0.5) {
    const o = Color.from(other), w = clamp01(weight);
    return Color.fromRGB(this.rgb.map((c, i) => c * (1 - w) + o.rgb[i] * w));
  }
  multiply(other) { const o = Color.from(other); return typeof other === "number" && !(other instanceof Color) ? Color.fromRGB(this.rgb.map(c => c * other)) : Color.fromRGB(this.rgb.map((c, i) => c * o.rgb[i])); }
  add(other) { const o = Color.from(other); return Color.fromRGB(this.rgb.map((c, i) => c + o.rgb[i])); }
  subtract(other) { const o = Color.from(other); return Color.fromRGB(this.rgb.map((c, i) => c - o.rgb[i])); }
  maximize(other) { const o = Color.from(other); return Color.fromRGB(this.rgb.map((c, i) => Math.max(c, o.rgb[i]))); }
  minimize(other) { const o = Color.from(other); return Color.fromRGB(this.rgb.map((c, i) => Math.min(c, o.rgb[i]))); }
}
