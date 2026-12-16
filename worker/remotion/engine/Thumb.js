import React from "react";
import { AbsoluteFill, Img } from "remotion";
import { h, FONT, extrude } from "./util.js";

// A 1280x720 YouTube thumbnail: blurred, boosted frame from the video as backdrop, the sharp vertical frame on a tilted
// "phone", huge outlined headline words, and a starburst badge for topics that are taking off right now.
const star = (cx, cy, r1, r2, n) => Array.from({ length: n * 2 }, (_, i) => { const a = (Math.PI * i) / n - Math.PI / 2, r = i % 2 ? r2 : r1; return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`; }).join(" ");

export const Thumb = ({ lines = [], size = 150, theme = {}, channel = "", bg = "", badge = "" }) => {
  const A = theme.accent || "#ffe600", B1 = theme.bg1 || "#0d1024", B2 = theme.bg2 || "#3a1c6e";
  const stroke = Math.max(6, Math.round(size * 0.07));
  const word = (text, i) => h("div", { key: i, style: { fontSize: size, fontWeight: 900, lineHeight: 0.98, letterSpacing: -2, textTransform: "uppercase", color: i === lines.length - 1 ? A : "#fff", WebkitTextStroke: `${stroke}px #0b0b14`, paintOrder: "stroke fill", textShadow: extrude(10, "#0b0b14"), whiteSpace: "nowrap" } }, text);
  return h(AbsoluteFill, { style: { fontFamily: FONT, background: `linear-gradient(135deg, ${B1}, ${B2})`, overflow: "hidden" } },
    bg ? h(Img, { src: bg, style: { position: "absolute", left: -80, top: -80, width: 1440, height: 880, objectFit: "cover", filter: "blur(22px) saturate(1.7) brightness(0.5)" } }) : null,
    h("div", { style: { position: "absolute", inset: 0, background: `radial-gradient(circle at 78% 50%, ${A}66 0%, transparent 55%), linear-gradient(90deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 65%)` } }),
    // the vertical frame as a glowing, tilted phone
    h("div", { style: { position: "absolute", right: 70, top: 46, width: 340, height: 604, transform: "perspective(1600px) rotateY(-14deg) rotateZ(5deg)", borderRadius: 40, border: `10px solid ${A}`, boxShadow: `0 0 70px ${A}aa, 0 30px 60px rgba(0,0,0,0.6)`, overflow: "hidden", background: B1 } },
      bg ? h(Img, { src: bg, style: { width: "100%", height: "100%", objectFit: "cover" } }) : null,
      h("div", { style: { position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 35%)" } })),
    // headline
    h("div", { style: { position: "absolute", left: 56, top: 0, bottom: 0, width: 820, display: "flex", flexDirection: "column", justifyContent: "center", gap: 6, transform: "rotate(-3deg)" } }, ...lines.map(word)),
    badge ? h("svg", { width: 230, height: 230, viewBox: "0 0 230 230", style: { position: "absolute", right: 360, top: 18, transform: "rotate(-12deg)", filter: "drop-shadow(0 10px 14px rgba(0,0,0,0.55))" } },
      h("polygon", { points: star(115, 115, 112, 84, 14), fill: "#ff2d2d", stroke: "#fff", strokeWidth: 6, strokeLinejoin: "round" }),
      h("text", { x: 115, y: 132, textAnchor: "middle", fontSize: badge.length > 4 ? 40 : 54, fontWeight: 900, fill: "#fff", fontFamily: FONT }, badge)) : null,
    channel ? h("div", { style: { position: "absolute", left: 56, bottom: 34, padding: "8px 22px", borderRadius: 99, background: "rgba(0,0,0,0.6)", border: `3px solid ${A}`, color: "#fff", fontSize: 30, fontWeight: 800, letterSpacing: 1 } }, channel) : null);
};
