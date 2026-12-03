"use client";
import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { Github, X } from "lucide-react";

export default function AuthModal() {
  const [isOpen, setIsOpen] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const handleGitHubSignIn = async () => {
    setIsSigningIn(true);
    try {
      await signIn("github", { callbackUrl: "/dashboard" });
    } catch {
      setIsSigningIn(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="border border-black bg-black text-white px-8 py-3 font-orbitron uppercase cursor-pointer text-xs md:text-sm tracking-widest hover:bg-zinc-800 active:scale-[0.97] transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black w-full sm:w-auto"
      >
        Sign in
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 md:p-10">
          <div
            className="animate-backdrop-fade absolute inset-0 bg-white/60 backdrop-blur-md"
            onClick={() => setIsOpen(false)}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-modal-title"
            className="animate-modal-pop relative w-full max-w-lg bg-white text-black border-[3px] border-black p-5 sm:p-8 md:p-10 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] md:shadow-[16px_16px_0px_0px_rgba(0,0,0,1)] overflow-y-auto overscroll-contain max-h-[90dvh]"
          >
            <button
              type="button"
              aria-label="Close sign in dialog"
              onClick={() => setIsOpen(false)}
              className="absolute top-3 right-3 sm:top-4 sm:right-4 text-black hover:rotate-90 transition-transform p-2.5 min-w-10 min-h-10 flex items-center justify-center cursor-pointer"
            >
              <X size={24} />
            </button>

            <div className="font-orbitron">
              <h2
                id="auth-modal-title"
                className="text-2xl md:text-4xl font-black uppercase mb-2 tracking-tighter text-black leading-none pr-10"
              >
                Identity <br /> Check
              </h2>
              <p className="text-[10px] md:text-xs text-zinc-500 uppercase tracking-[0.2em] mb-6 sm:mb-10">
                Authorization required to proceed
              </p>

              <button
                type="button"
                disabled={isSigningIn}
                onClick={handleGitHubSignIn}
                className="w-full flex items-center justify-center gap-3 sm:gap-4 border border-black bg-black text-white px-4 sm:px-6 py-3.5 sm:py-4 font-orbitron uppercase text-xs md:text-sm tracking-wider sm:tracking-widest hover:bg-zinc-800 disabled:opacity-60 transition-all active:translate-x-1 active:translate-y-1 cursor-pointer"
              >
                <Github size={20} className="shrink-0" />
                <span>{isSigningIn ? "Redirecting..." : "Sign in with GitHub"}</span>
              </button>

              <div className="mt-8 sm:mt-12 pt-4 border-t border-zinc-100 flex flex-wrap justify-between items-center gap-2 text-[9px] text-zinc-400 uppercase tracking-widest">
                <span>Node_Auth_v2</span>
                <span className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 motion-safe:animate-pulse" />
                  System Online
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
