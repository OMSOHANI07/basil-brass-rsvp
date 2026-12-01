import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Basil & Brass — Every seat, accounted for.";

export default function OG() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: "#0E0E0F",
        color: "#F3EEE3",
      }}
    >
      <div style={{ fontSize: 22, letterSpacing: 10, color: "#D4B483" }}>BASIL &amp; BRASS</div>
      <div
        style={{
          width: 420,
          height: 2,
          margin: "28px 0",
          background: "linear-gradient(90deg, transparent, #B08D57, #D4B483, #B08D57, transparent)",
        }}
      />
      <div style={{ fontSize: 84, fontFamily: "Georgia, serif" }}>Every seat,</div>
      <div
        style={{
          fontSize: 84,
          fontFamily: "Georgia, serif",
          fontStyle: "italic",
          color: "#D4B483",
        }}
      >
        accounted for.
      </div>
    </div>,
    size,
  );
}
