"use client";
import React, { useEffect, useRef } from "react";
import Link from "next/link";
import anime from "animejs";
import {
  Activity,
  Terminal,
  ShieldCheck,
  Zap,
  Bot,
  Search,
  ArrowRight,
  ArrowDown,
  ArrowUpRight,
} from "lucide-react";
import LoginBtn from "@/components/login-btn";
import DevOpsGuardianDiagram from "@/components/landing/DevOpsGuardianDiagram";
import { useSession } from "next-auth/react";

export default function Home() {
  const text = "DriftSeeker: DevOps Guardian";
  const getDelay = (index: number) => index * 0.045;
  const { data: session } = useSession();
  const architectureRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const container = architectureRef.current;
    if (!container) return;

    const cards = Array.from(
      container.querySelectorAll<HTMLElement>("[data-arch-card]")
    );
    if (cards.length === 0) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const revealImmediately = () => {
      cards.forEach((card) => {
        card.style.opacity = "1";
        card.style.transform = "";
      });
    };

    if (prefersReducedMotion || typeof IntersectionObserver === "undefined") {
      revealImmediately();
      return;
    }

    let hasAnimated = false;
    const runStaggerReveal = () => {
      if (hasAnimated) return;
      hasAnimated = true;
      anime.remove(cards);
      anime({
        targets: cards,
        opacity: [0, 1],
        translateY: [24, 0],
        scale: [0.97, 1],
        delay: anime.stagger(75, { start: 80 }),
        duration: 620,
        easing: "easeOutExpo",
        complete: () => {
          cards.forEach((card) => {
            card.style.transform = "";
          });
        },
      });
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          runStaggerReveal();
          observer.disconnect();
        }
      },
      { threshold: 0.08 }
    );

    observer.observe(container);

    return () => {
      observer.disconnect();
      anime.remove(cards);
    };
  }, []);

  const handleCardPointerMove = (e: React.PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType !== "mouse") return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
  };

  const cardsData = [
    {
      icon: <Activity size={28} strokeWidth={1.5} />,
      title: "Live Uptime Monitor",
      href: "/monitors",
      content:
        "Instantly detects when critical services go offline. Powered by Node.js, gRPC & Telegram alerts to notify admins the second a heartbeat is missed.",
    },
    {
      icon: <Search size={28} strokeWidth={1.5} />,
      title: "Drift Detection Engine",
      href: "/drift",
      content:
        "Automatically compares live Docker container env vars, resource limits, and ports against your official GitHub Dockerfile or Compose spec to flag manual hotfixes.",
    },
    {
      icon: <Terminal size={28} strokeWidth={1.5} />,
      title: "Integrated Web Shell",
      href: "/console",
      content:
        "Secure, in-browser sandboxed bash workspace with multi-tab sessions and Team mode collaboration for live issue remediation without external SSH clients.",
    },
    {
      icon: <Zap size={28} strokeWidth={1.5} />,
      title: "Redis Speed Layer",
      href: "/monitors",
      content:
        "High-performance caching and WebSocket pushes ensure real-time dashboard updates without hitting API rate limits.",
    },
    {
      icon: <Bot size={28} strokeWidth={1.5} />,
      title: "Automated A/B Pipelines",
      href: "/pipelines",
      content:
        "GitHub Actions stress testing validates candidate branches against baseline throughput and latency gates.",
    },
    {
      icon: <ShieldCheck size={28} strokeWidth={1.5} />,
      title: "Auth & Security",
      href: "/dashboard",
      content:
        "Enterprise-grade access control via NextAuth, securing the dashboard and API endpoints for authorized DevOps personnel only.",
    },
  ];

  const scrollToArchitecture = () => {
    const el = document.getElementById("architecture");
    el?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="relative w-full min-h-screen bg-white text-black flex pl-12 sm:pl-16 md:pl-16 lg:pl-18">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 landing-grid-bg opacity-80"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-44 overflow-hidden"
      >
        <div className="animate-scan-sweep h-20 w-full bg-gradient-to-b from-transparent via-zinc-900/[0.035] to-transparent" />
      </div>

      <main className="relative z-10 w-full flex flex-col items-center overflow-x-hidden p-6 md:p-12 lg:p-20">
        <h1
          aria-label={text}
          className="mt-10 md:mt-14 text-2xl sm:text-4xl md:text-6xl lg:text-7xl text-black font-orbitron font-semibold md:font-extrabold text-center leading-tight"
        >
          <span aria-hidden="true">
            {text.split(" ").map((word, wordIndex) => (
              <span
                key={wordIndex}
                className="inline-block whitespace-nowrap overflow-hidden align-bottom"
              >
                {word.split("").map((char, charIndex) => (
                  <span
                    key={charIndex}
                    className="inline-block animate-reveal"
                    style={{
                      animationDelay: `${getDelay(wordIndex * 10 + charIndex)}s`,
                    }}
                  >
                    {char}
                  </span>
                ))}
                <span className="inline-block">&nbsp;</span>
              </span>
            ))}
          </span>
        </h1>

        <p
          className="animate-hero-fade mt-6 text-zinc-600 font-mono text-xs sm:text-sm md:text-base max-w-xl text-center"
          style={{ animationDelay: "0.35s" }}
        >
          Initializing search protocols. Access top-tier developer modules, CLI
          extensions, and system architectures below.
        </p>

        {session ? (
          <div
            className="animate-hero-fade mt-8 flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto text-black"
            style={{ animationDelay: "0.48s" }}
          >
            <h3>
              Welcome back, <b>{session.user?.name}</b>
            </h3>
            <Link
              href="/dashboard"
              className="group inline-flex items-center justify-center gap-2 border border-black bg-black text-white px-6 py-2.5 font-orbitron uppercase text-xs tracking-widest hover:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              <span>Open Dashboard</span>
              <ArrowRight
                size={14}
                className="transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </Link>
          </div>
        ) : (
          <div
            className="animate-hero-fade mt-8 flex flex-col sm:flex-row gap-4 w-full sm:w-auto"
            style={{ animationDelay: "0.48s" }}
          >
            <LoginBtn />
            <button
              type="button"
              onClick={scrollToArchitecture}
              className="group inline-flex items-center justify-center gap-2 border border-black cursor-pointer bg-white/80 text-black px-6 py-3 font-orbitron uppercase text-xs md:text-sm tracking-widest hover:bg-black hover:text-white active:scale-[0.97] transition-[background-color,color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              <span>Explore Modules</span>
              <ArrowDown
                size={15}
                className="transition-transform duration-200 group-hover:translate-y-0.5"
                aria-hidden="true"
              />
            </button>
          </div>
        )}

        <div
          className="animate-line-draw w-full max-w-7xl mx-auto mt-16 mb-4 border-b border-zinc-300"
          style={{ animationDelay: "0.52s" }}
        />

        <DevOpsGuardianDiagram isAuthenticated={Boolean(session)} />

        <section
          id="architecture"
          ref={architectureRef}
          className="w-full max-w-7xl mx-auto mb-20"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 w-full p-4 sm:p-8 bg-zinc-100/90 mt-10 border border-zinc-200/80">
            {cardsData.map((card, index) => (
              <Link
                key={card.title}
                href={session ? card.href : "#architecture"}
                data-arch-card
                onPointerMove={handleCardPointerMove}
                className="arch-card-entrance group relative flex flex-col justify-between overflow-hidden border border-zinc-800 bg-zinc-950 p-6 md:p-8 hover:bg-zinc-900 hover:-translate-y-1 hover:shadow-[6px_6px_0px_0px_rgba(24,24,27,0.22)] focus-visible:-translate-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black transition-[transform,background-color,box-shadow] duration-300 ease-out min-h-80"
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                  style={{
                    background:
                      "radial-gradient(280px circle at var(--spot-x, 50%) var(--spot-y, 25%), rgba(255,255,255,0.08), transparent 70%)",
                  }}
                />
                <div className="absolute top-0 left-0 h-0.5 w-full bg-zinc-100 origin-left scale-x-[0.16] group-hover:scale-x-100 group-focus-visible:scale-x-100 transition-transform duration-300 ease-out" />

                <div className="relative flex justify-between items-start gap-2 mb-8">
                  <span className="inline-flex items-center gap-2 text-[10px] font-mono text-zinc-500 group-hover:text-zinc-300 transition-colors duration-200">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-emerald-400 motion-safe:animate-pulse"
                      aria-hidden="true"
                    />
                    SYS.{String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="flex items-center gap-2">
                    <ArrowUpRight
                      size={18}
                      className="text-zinc-600 group-hover:text-zinc-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-focus-visible:translate-x-0.5 group-focus-visible:-translate-y-0.5 transition-[color,transform] duration-200"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div className="relative mb-5 text-zinc-400 group-hover:text-zinc-100 group-hover:scale-110 group-focus-visible:scale-110 origin-left transition-[color,transform] duration-300 ease-out">
                  {card.icon}
                </div>

                <div className="relative mt-auto">
                  <h2 className="text-xl sm:text-2xl text-zinc-100 font-orbitron font-bold tracking-wider uppercase mb-3">
                    {card.title}
                  </h2>
                  <p className="text-sm text-zinc-400 font-sans leading-relaxed group-hover:text-zinc-300 transition-colors duration-200">
                    {card.content}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        <footer
          className="animate-hero-fade w-full max-w-7xl mx-auto py-8 border-t border-zinc-200 flex flex-col md:flex-row justify-between items-center gap-6 mt-auto"
          style={{ animationDelay: "0.6s" }}
        >
          <div className="flex flex-wrap items-center justify-center gap-4">
            <h3 className="font-orbitron font-bold text-xl text-black tracking-widest">
              DriftSeeker
            </h3>
            <span className="inline-flex items-center gap-2 border border-zinc-300 bg-white/90 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-700">
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span>Telemetry Protocol // Online</span>
            </span>
          </div>
          <div className="flex gap-6 font-mono text-xs text-zinc-500 uppercase tracking-wider">
            {session?.user?.username && (
              <a
                href={`https://github.com/${encodeURIComponent(session.user.username)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-black hover:-translate-y-0.5 transition-[color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
              >
                GitHub
              </a>
            )}
            <Link
              href="/console"
              className="hover:text-black hover:-translate-y-0.5 transition-[color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Terminal
            </Link>
            <Link
              href="/monitors"
              className="hover:text-black hover:-translate-y-0.5 transition-[color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Monitors
            </Link>
            <Link
              href="/pipelines"
              className="hover:text-black hover:-translate-y-0.5 transition-[color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
            >
              Pipelines
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
