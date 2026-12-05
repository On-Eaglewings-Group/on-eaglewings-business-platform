import Link from "next/link";
import { NAVIGATION } from "@/lib/navigation";

export const Sidebar = () => (
  <aside className="sticky top-0 z-20 hidden h-screen w-64 shrink-0 flex-col bg-midnight-navy text-warm-white md:flex">
    <Link href="/" className="flex h-16 items-center gap-3 border-b border-white/10 px-6">
      <span className="flex h-8 w-8 items-center justify-center rounded bg-champagne-gold text-sm font-bold text-midnight-navy">OEG</span>
      <span className="font-semibold">OEG Office</span>
    </Link>
    <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary navigation">
      {NAVIGATION.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="block rounded-medium px-3 py-2.5 text-sm font-medium text-warm-white/85 hover:bg-white/10 hover:text-warm-white"
        >
          {item.title}
        </Link>
      ))}
    </nav>
  </aside>
);

export default Sidebar;
