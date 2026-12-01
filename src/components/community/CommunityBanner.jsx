export default function CommunityBanner() {
  return (
    <aside
      aria-label="Cloud room service update"
      className="relative z-50 w-full border-b border-amber-400/30 bg-[#211b12] text-amber-100"
    >
      <p className="mx-auto max-w-7xl px-4 py-2 text-center text-xs leading-relaxed sm:text-sm">
        <strong>Cloud rooms are temporarily unavailable.</strong>{' '}
        We’re working to restore service as soon as possible.
      </p>
    </aside>
  );
}
