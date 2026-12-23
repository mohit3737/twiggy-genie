"use client";

import { useChat } from "@ai-sdk/react";
import { useEffect, useRef, useState } from "react";
import {
  Send,
  Mic,
  MicOff,
  Sparkles,
  Wrench,
  ChevronDown,
  ChevronUp,
  Volume2,
  VolumeX,
} from "lucide-react";

function getTimeBasedSuggestions(): string[] {
  const hr = new Date().getHours();
  if (hr < 11) {
    return [
      "Morning breakfast: crispy dosa under ₹200",
      "Light Jain breakfast with zero peanuts",
    ];
  }
  if (hr < 16) {
    return [
      "Order something spicy under ₹300 within 30 mins",
      "Veg lunch thali or biryani under ₹350",
    ];
  }
  if (hr < 20) {
    return [
      "Evening chai-time chaat under ₹200",
      "Bhai ek mast spicy snack mangva de under 250",
    ];
  }
  return [
    "Dinner: North Indian paneer under ₹350",
    "Bhai ek mast biryani mangva de, fast delivery",
  ];
}

export function GenieChat({
  externalPrompt,
  onClearExternalPrompt,
  onTurnComplete,
}: {
  externalPrompt: string;
  onClearExternalPrompt: () => void;
  onTurnComplete: () => void;
}) {
  const { messages, input, setInput, handleInputChange, handleSubmit, isLoading, append, error } =
    useChat({
      api: "/api/chat",
      onFinish: () => {
        onTurnComplete();
      },
    });

  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (externalPrompt) {
      setInput(externalPrompt);
      onClearExternalPrompt();
    }
  }, [externalPrompt, setInput, onClearExternalPrompt]);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!ttsEnabled || isLoading || messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last.role === "assistant" && last.content && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(last.content.slice(0, 260));
      window.speechSynthesis.speak(utter);
    }
  }, [isLoading, messages, ttsEnabled]);

  function startVoiceInput() {
    const SpeechRecognition =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Speech recognition is not supported in this browser. Try Chrome or Edge.");
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recognition = new (SpeechRecognition as any)();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    setListening(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setInput(transcript);
      setListening(false);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  const suggestions = getTimeBasedSuggestions();

  return (
    <section className="bg-white border border-slate-200 rounded-2xl flex flex-col h-full overflow-hidden">
      <header className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">Genie by Twiggy</h1>
            <p className="text-[11px] text-slate-500">
              MCP-powered • Hinglish + Voice + Guardrails
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setTtsEnabled(!ttsEnabled)}
          title="Toggle voice readback"
          className={`p-2 rounded-lg border text-xs flex items-center gap-1 ${
            ttsEnabled
              ? "bg-orange-50 border-orange-300 text-orange-700"
              : "border-slate-200 text-slate-500"
          }`}
        >
          {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="py-10 text-center space-y-4">
            <div className="text-base font-semibold text-slate-800">
              What are you craving right now?
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Try English or Hinglish. Genie automatically respects your diet, allergens,
              budget, and checks every order before placing it.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => append({ role: "user", content: s })}
                  className="text-xs px-3 py-1.5 rounded-full bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 transition"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col gap-1.5 ${
              m.role === "user" ? "items-end" : "items-start"
            }`}
          >
            {m.toolInvocations && m.toolInvocations.length > 0 && (
              <div className="w-full max-w-[90%] space-y-1">
                {m.toolInvocations.map((ti) => {
                  const open = expandedTools[ti.toolCallId];
                  return (
                    <div
                      key={ti.toolCallId}
                      className="text-[11px] bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTools((prev) => ({
                            ...prev,
                            [ti.toolCallId]: !prev[ti.toolCallId],
                          }))
                        }
                        className="w-full flex items-center justify-between text-slate-700 font-medium"
                      >
                        <span className="flex items-center gap-1.5">
                          <Wrench className="w-3 h-3 text-orange-500" />
                          <span>{ti.toolName}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                            {ti.state}
                          </span>
                        </span>
                        {open ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {open && (
                        <pre className="mt-1.5 text-[10px] text-slate-600 overflow-x-auto whitespace-pre-wrap">
                          {JSON.stringify(
                            {
                              args: ti.args,
                              result: "result" in ti ? ti.result : undefined,
                            },
                            null,
                            2
                          )}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {m.content && (
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                  m.role === "user"
                    ? "bg-orange-500 text-white"
                    : "bg-slate-100 text-slate-900"
                }`}
              >
                {m.content}
              </div>
            )}
          </div>
        ))}
        {error && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            {error.message || "Chat request failed. Check your LLM API key in .env."}
          </div>
        )}
        <div ref={scrollRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-slate-100 flex items-center gap-2 bg-slate-50/50"
      >
        <button
          type="button"
          onClick={startVoiceInput}
          title="Voice ordering (en-IN / Hinglish)"
          className={`p-2.5 rounded-xl border transition ${
            listening
              ? "bg-red-500 text-white border-red-500 animate-pulse"
              : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
          }`}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>
        <input
          value={input}
          onChange={handleInputChange}
          placeholder="Ask Genie (e.g. 'spicy veg under 300 in 30 mins, no peanuts')..."
          className="flex-1 bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
        />
        <button
          type="submit"
          disabled={isLoading || !input.trim()}
          className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-1.5"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
