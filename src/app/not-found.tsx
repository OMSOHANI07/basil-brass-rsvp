import { MagneticButton } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-6 pt-24 text-center">
      <div className="eyebrow">404</div>
      <h1 className="font-display mt-3 text-5xl">This table is not set.</h1>
      <p className="mt-3 text-ink-soft">
        The page you are looking for does not exist, or the evening has moved.
      </p>
      <div className="mt-8">
        <MagneticButton href="/">Return to the lobby</MagneticButton>
      </div>
    </div>
  );
}
