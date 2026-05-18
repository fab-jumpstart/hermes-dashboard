export function Backdrop() {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[1]"
        style={{
          backgroundColor: "var(--background-base)",
        }}
      />

      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-[2]"
        style={{
          backgroundImage:
            "linear-gradient(to bottom, color-mix(in srgb, var(--midground-base) 4%, transparent), transparent 34%), linear-gradient(to right, color-mix(in srgb, var(--midground-base) 6%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--midground-base) 6%, transparent) 1px, transparent 1px)",
          backgroundSize: "auto, 48px 48px, 48px 48px",
          opacity: "var(--component-backdrop-grid-opacity, 0.35)",
        }}
      />
    </>
  );
}
