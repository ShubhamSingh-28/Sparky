import React, { useState, useEffect, useRef } from "react";

// --- TYPES ---
export interface ToolCallState {
  toolCallId: string;
  name: string;
  args: any;
  result?: any;
  status: "running" | "success" | "error";
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  timestamp: string;
  toolCalls?: ToolCallState[];
}

export interface ConversationSession {
  id: string;
  title: string;
  createdAt: string;
}

// --- APP COMPONENT ---
export default function App() {
  // --- STATE ---
  const [sessions, setSessions] = useState<ConversationSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Map of local UUID session ID -> backend Postgres UUID conversationId
  const [sessionMap, setSessionMap] = useState<Record<string, string>>({});

  // UI state
  const [isHelpPanelOpen, setIsHelpPanelOpen] = useState(true);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitleInput, setEditTitleInput] = useState("");

  // --- REFS ---
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // --- LOAD SESSIONS & MAP ON INIT ---
  useEffect(() => {
    // Load sessions
    const storedSessions = localStorage.getItem("sparkcart_sessions");
    if (storedSessions) {
      try {
        const parsed = JSON.parse(storedSessions);
        setSessions(parsed);
        if (parsed.length > 0) {
          setActiveSessionId(parsed[0].id);
        }
      } catch (e) {
        console.error("Error parsing stored sessions", e);
      }
    } else {
      // Create a default first session if none exists
      const defaultId = crypto.randomUUID();
      const defaultSession: ConversationSession = {
        id: defaultId,
        title: "Welcome Chat Session",
        createdAt: new Date().toLocaleString(),
      };
      setSessions([defaultSession]);
      setActiveSessionId(defaultId);
      localStorage.setItem("sparkcart_sessions", JSON.stringify([defaultSession]));
    }

    // Load session mapping (local UUID to db Postgres UUID)
    const storedMap = localStorage.getItem("sparkcart_session_map");
    if (storedMap) {
      try {
        setSessionMap(JSON.parse(storedMap));
      } catch (e) {
        console.error("Error parsing stored session map", e);
      }
    }
  }, []);

  // --- PERSIST SESSIONS ON CHANGE ---
  const saveSessionsToStorage = (updatedSessions: ConversationSession[]) => {
    setSessions(updatedSessions);
    localStorage.setItem("sparkcart_sessions", JSON.stringify(updatedSessions));
  };

  // --- TRIGGER LOAD MESSAGES WHEN ACTIVE SESSION CHANGES ---
  useEffect(() => {
    if (activeSessionId) {
      loadSessionHistory(activeSessionId);
    } else {
      setMessages([]);
    }
  }, [activeSessionId]);

  // --- AUTO-SCROLL TO BOTTOM ---
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  // --- AUTO-GROW TEXTAREA ---
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [input]);

  // --- LOAD HISTORY HELPER ---
  const loadSessionHistory = async (sessionId: string) => {
    setIsLoadingHistory(true);
    setErrorMsg(null);

    // 1. Try to fetch from DB first if we have a mapping
    const dbConvId = sessionMap[sessionId];
    if (dbConvId) {
      try {
        const backendBaseUrl = import.meta.env.VITE_API_URL || "http://localhost:5000";
        const res = await fetch(`${backendBaseUrl}/api/chat/history/${dbConvId}`);
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            const mapped: Message[] = json.data.map((m: any) => ({
              id: m.id,
              role: m.role,
              content: m.content || "",
              timestamp: new Date(m.createdAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              }),
              toolCalls: m.toolCalls ? (Array.isArray(m.toolCalls) ? m.toolCalls : []) : [],
            }));
            setMessages(mapped);
            localStorage.setItem(`sparkcart_messages_${sessionId}`, JSON.stringify(mapped));
            setIsLoadingHistory(false);
            return;
          }
        }
      } catch (err: any) {
        console.error("Failed to load history from backend API", err);
      }
    }

    // 2. Fallback: Check local storage if offline, fetch failed, or no DB mapping yet
    const localHistory = localStorage.getItem(`sparkcart_messages_${sessionId}`);
    if (localHistory) {
      try {
        setMessages(JSON.parse(localHistory));
        setIsLoadingHistory(false);
        return;
      } catch (e) {
        console.error("Error parsing local message history", e);
      }
    }

    // 3. Fallback to empty if brand new
    setMessages([]);
    setIsLoadingHistory(false);
  };

  // --- SAVE MESSAGES TO LOCALSTORAGE ---
  const saveSessionMessages = (sessionId: string, updatedMessages: Message[]) => {
    localStorage.setItem(`sparkcart_messages_${sessionId}`, JSON.stringify(updatedMessages));
  };

  // --- CREATE NEW CHAT SESSION ---
  const handleCreateNewChat = () => {
    if (isStreaming) return;
    const newId = crypto.randomUUID();
    const newSession: ConversationSession = {
      id: newId,
      title: `New Chat Session`,
      createdAt: new Date().toLocaleString(),
    };
    const updated = [newSession, ...sessions];
    saveSessionsToStorage(updated);
    setActiveSessionId(newId);
    setMessages([]);
    setErrorMsg(null);
  };

  // --- DELETE CHAT SESSION ---
  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (isStreaming && activeSessionId === sessionId) {
      alert("Cannot delete the active session while streaming response.");
      return;
    }

    if (confirm("Are you sure you want to delete this chat session?")) {
      const updated = sessions.filter((s) => s.id !== sessionId);
      saveSessionsToStorage(updated);

      // Clean up messages in local storage
      localStorage.removeItem(`sparkcart_messages_${sessionId}`);

      // Clean up map
      const updatedMap = { ...sessionMap };
      delete updatedMap[sessionId];
      setSessionMap(updatedMap);
      localStorage.setItem("sparkcart_session_map", JSON.stringify(updatedMap));

      // Handle active session redirection
      if (activeSessionId === sessionId) {
        if (updated.length > 0) {
          setActiveSessionId(updated[0].id);
        } else {
          setActiveSessionId(null);
        }
      }
    }
  };

  // --- START EDITING SESSION TITLE ---
  const startEditingSession = (session: ConversationSession, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSessionId(session.id);
    setEditTitleInput(session.title);
  };

  // --- SAVE SESSION TITLE ---
  const saveSessionTitle = (sessionId: string) => {
    if (!editTitleInput.trim()) return;
    const updated = sessions.map((s) =>
      s.id === sessionId ? { ...s, title: editTitleInput.trim() } : s
    );
    saveSessionsToStorage(updated);
    setEditingSessionId(null);
  };

  // --- CANCEL CHAT STREAMING ---
  const handleAbortStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsStreaming(false);
    }
  };

  // --- SUBMIT USER MESSAGE ---
  const handleSendMessage = async (textToSend?: string) => {
    const rawText = textToSend || input;
    if (!rawText.trim() || isStreaming) return;

    const userText = rawText.trim();
    if (!textToSend) setInput(""); // Clear typing input

    let activeId = activeSessionId;

    // 1. Check if we need to auto-create a session
    if (!activeId) {
      activeId = crypto.randomUUID();
      const newSession: ConversationSession = {
        id: activeId,
        title: userText.length > 30 ? userText.slice(0, 30) + "..." : userText,
        createdAt: new Date().toLocaleString(),
      };
      saveSessionsToStorage([newSession]);
      setActiveSessionId(activeId);
    } else {
      // If active session has a default title, rename it to the first message's content
      setSessions((prev) => {
        const updated = prev.map((s) =>
          s.id === activeId && s.title.startsWith("New Chat")
            ? { ...s, title: userText.length > 30 ? userText.slice(0, 30) + "..." : userText }
            : s
        );
        localStorage.setItem("sparkcart_sessions", JSON.stringify(updated));
        return updated;
      });
    }

    // 2. Add User message
    const userMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: userText,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    saveSessionMessages(activeId, nextMessages);

    setIsStreaming(true);
    setErrorMsg(null);

    // 3. Set up Assistant message placeholder
    const assistantMsgId = crypto.randomUUID();
    let assistantMsg: Message = {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      toolCalls: [],
    };

    setMessages((prev) => [...prev, assistantMsg]);

    // 4. Create AbortController for fetch stream
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const backendBaseUrl = import.meta.env.VITE_API_URL || "http://localhost:5000";
      const dbConvId = sessionMap[activeId] || undefined;

      const response = await fetch(`${backendBaseUrl}/api/chat/message`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "text/event-stream",
        },
        body: JSON.stringify({
          message: userText,
          conversationId: dbConvId,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || errJson.message || `HTTP Status ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("No reader stream available on response body.");
      }

      const decoder = new TextDecoder();
      let streamBuffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        streamBuffer += decoder.decode(value, { stream: true });
        const lines = streamBuffer.split("\n");
        streamBuffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("data: ")) {
            const jsonStr = trimmed.slice(6);
            try {
              const chunk = JSON.parse(jsonStr);

              if (chunk.type === "session") {
                const returnedDbId = chunk.content;
                setSessionMap((prev) => {
                  const updated = { ...prev, [activeId!]: returnedDbId };
                  localStorage.setItem("sparkcart_session_map", JSON.stringify(updated));
                  return updated;
                });
              } else if (chunk.type === "text") {
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id === assistantMsgId) {
                      const newContent = m.content + chunk.content;
                      assistantMsg = { ...m, content: newContent };
                      return assistantMsg;
                    }
                    return m;
                  })
                );
              } else if (chunk.type === "tool-call") {
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id === assistantMsgId) {
                      const existingToolCalls = m.toolCalls || [];
                      if (existingToolCalls.some((tc) => tc.toolCallId === chunk.toolCallId)) {
                        return m;
                      }
                      let parsedArgs = {};
                      try {
                        parsedArgs = JSON.parse(chunk.content);
                      } catch {
                        parsedArgs = chunk.content;
                      }
                      const updatedToolCalls = [
                        ...existingToolCalls,
                        {
                          toolCallId: chunk.toolCallId,
                          name: chunk.name,
                          args: parsedArgs,
                          status: "running" as const,
                        },
                      ];
                      assistantMsg = { ...m, toolCalls: updatedToolCalls };
                      return assistantMsg;
                    }
                    return m;
                  })
                );
              } else if (chunk.type === "tool-result") {
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id === assistantMsgId) {
                      const existingToolCalls = m.toolCalls || [];
                      let parsedResult = {};
                      try {
                        parsedResult = JSON.parse(chunk.content);
                      } catch {
                        parsedResult = chunk.content;
                      }
                      const updatedToolCalls = existingToolCalls.map((tc) =>
                        tc.toolCallId === chunk.toolCallId
                          ? { ...tc, status: "success" as const, result: parsedResult }
                          : tc
                      );
                      assistantMsg = { ...m, toolCalls: updatedToolCalls };
                      return assistantMsg;
                    }
                    return m;
                  })
                );
              } else if (chunk.type === "error") {
                setErrorMsg(chunk.content);
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id === assistantMsgId) {
                      const newContent = m.content + `\n\n*(Error: ${chunk.content})*`;
                      assistantMsg = { ...m, content: newContent };
                      return assistantMsg;
                    }
                    return m;
                  })
                );
              } else if (chunk.type === "done") {
                // Stream finished cleanly
              }
            } catch (jsonErr) {
              console.error("Error parsing SSE JSON segment:", jsonErr);
            }
          }
        }
      }
    } catch (err: any) {
      if (err.name === "AbortError") {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === assistantMsgId) {
              const newContent = m.content + "\n\n*(Conversation generation paused by user.)*";
              assistantMsg = { ...m, content: newContent };
              return assistantMsg;
            }
            return m;
          })
        );
      } else {
        console.error("Fetch Stream Exception:", err);
        setErrorMsg(err.message || "An unexpected error occurred.");
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === assistantMsgId) {
              const newContent = m.content
                ? m.content + `\n\n*(Network Error: ${err.message})*`
                : `*(Network Error: ${err.message})*`;
              assistantMsg = { ...m, content: newContent };
              return assistantMsg;
            }
            return m;
          })
        );
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
      // Persist the completed assistant generation to LocalStorage
      // Note: We read messages state freshly because async updates occurred
      setMessages((prev) => {
        saveSessionMessages(activeId!, prev);
        return prev;
      });
    }
  };

  // --- KEY DOWN IN TEXTAREA (ENTER SENDS, SHIFT+ENTER NEWLINE) ---
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // --- CHIP SUGGESTION CLICK ---
  const handleSuggestionClick = (text: string) => {
    if (isStreaming) return;
    setInput(text);
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  };

  // --- MARKDOWN RENDER HELPER ---
  const renderMarkdown = (content: string) => {
    if (!content) return null;
    const sections = content.split("\n\n");

    return sections.map((section, idx) => {
      const trimmed = section.trim();
      if (!trimmed) return null;

      // Intercept and style custom error strings
      if (trimmed.includes("*(Error:")) {
        const errMatch = trimmed.match(/\*\(Error:\s*([\s\S]*?)\)\*/);
        const errMsg = errMatch ? errMatch[1] : trimmed.replace(/^\*\(Error:\s*|\)\*$/g, "");
        return (
          <div key={idx} className="bg-rose-50 border border-rose-100 rounded-xl p-4 text-xs text-rose-800 space-y-2 my-2 shadow-2xs border-l-3 border-l-rose-500 font-sans">
            <div className="flex items-center gap-1.5 font-bold text-rose-900 uppercase tracking-wide">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 text-rose-500">
                <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM8.28 7.22a.75.75 0 0 0-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l1.72-1.72a.75.75 0 0 0-1.06-1.06L10 8.94 8.28 7.22z" clipRule="evenodd" />
              </svg>
              <span>AI Service Offline</span>
            </div>
            <p className="leading-relaxed text-rose-700/90">{errMsg}</p>
            <div className="text-[10px] text-rose-500 font-semibold pt-1 border-t border-rose-100/50">
              💡 Please check your Gemini API key or try again in a few moments.
            </div>
          </div>
        );
      }

      // 1. Headers
      if (trimmed.startsWith("### ")) {
        return (
          <h3 key={idx} className="text-sm font-bold text-emerald-800 mt-3 mb-1.5 font-sans">
            {parseInlineMarkdown(trimmed.slice(4))}
          </h3>
        );
      }
      if (trimmed.startsWith("## ")) {
        return (
          <h2 key={idx} className="text-base font-extrabold text-emerald-900 mt-4 mb-2 border-b border-emerald-100 pb-1 font-sans">
            {parseInlineMarkdown(trimmed.slice(3))}
          </h2>
        );
      }
      if (trimmed.startsWith("# ")) {
        return (
          <h1 key={idx} className="text-lg font-black text-emerald-950 mt-4 mb-2 font-sans">
            {parseInlineMarkdown(trimmed.slice(2))}
          </h1>
        );
      }

      // 2. Unordered lists
      const lines = trimmed.split("\n");
      const isBulletList = lines.every(
        (line) =>
          line.trim().startsWith("- ") ||
          line.trim().startsWith("* ") ||
          line.trim().startsWith("• ")
      );
      if (isBulletList) {
        return (
          <ul key={idx} className="list-disc pl-5 space-y-1 my-2">
            {lines.map((line, lIdx) => {
              const bulletText = line.trim().replace(/^[-*•]\s+/, "");
              return (
                <li key={lIdx} className="text-sm text-slate-700 leading-relaxed font-sans">
                  {parseInlineMarkdown(bulletText)}
                </li>
              );
            })}
          </ul>
        );
      }

      // 3. Ordered lists
      const isOrderedList = lines.every((line) => /^\d+\.\s+/.test(line.trim()));
      if (isOrderedList) {
        return (
          <ol key={idx} className="list-decimal pl-5 space-y-1 my-2">
            {lines.map((line, lIdx) => {
              const listText = line.trim().replace(/^\d+\.\s+/, "");
              return (
                <li key={lIdx} className="text-sm text-slate-700 leading-relaxed font-sans">
                  {parseInlineMarkdown(listText)}
                </li>
              );
            })}
          </ol>
        );
      }

      // 4. Fallback Paragraph (with single newlines rendering as breaks)
      return (
        <p key={idx} className="text-sm text-slate-700 leading-relaxed mb-2.5 last:mb-0 font-sans">
          {lines.map((line, lIdx) => (
            <React.Fragment key={lIdx}>
              {lIdx > 0 && <br />}
              {parseInlineMarkdown(line)}
            </React.Fragment>
          ))}
        </p>
      );
    });
  };

  const parseInlineMarkdown = (text: string) => {
    let parts: (string | React.ReactNode)[] = [text];

    // Bold (**text**)
    parts = parts.flatMap((part) => {
      if (typeof part !== "string") return part;
      const splitPattern = /(\*\*.*?\*\*)/g;
      const subParts = part.split(splitPattern);
      return subParts.map((sub, sIdx) => {
        if (sub.startsWith("**") && sub.endsWith("**")) {
          return (
            <strong key={sIdx} className="font-semibold text-slate-900">
              {sub.slice(2, -2)}
            </strong>
          );
        }
        return sub;
      });
    });

    // Inline Code (`code`)
    parts = parts.flatMap((part) => {
      if (typeof part !== "string") return part;
      const splitPattern = /(`.*?`)/g;
      const subParts = part.split(splitPattern);
      return subParts.map((sub, sIdx) => {
        if (sub.startsWith("`") && sub.endsWith("`")) {
          return (
            <code
              key={sIdx}
              className="bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded font-mono text-xs border border-emerald-100"
            >
              {sub.slice(1, -1)}
            </code>
          );
        }
        return sub;
      });
    });

    // Emails and Order ID highlights (support@sparkcart.com or ORD-12345)
    parts = parts.flatMap((part) => {
      if (typeof part !== "string") return part;
      const splitPattern = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|ORD-\d+)/g;
      const subParts = part.split(splitPattern);
      return subParts.map((sub, sIdx) => {
        if (sub.includes("@")) {
          return (
            <a
              key={sIdx}
              href={`mailto:${sub}`}
              className="text-emerald-600 hover:underline font-medium hover:text-emerald-700"
            >
              {sub}
            </a>
          );
        }
        if (/^ORD-\d+$/i.test(sub)) {
          return (
            <span
              key={sIdx}
              className="font-mono text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-100 px-1.5 py-0.5 rounded shadow-xs ml-0.5 mr-0.5"
            >
              {sub.toUpperCase()}
            </span>
          );
        }
        return sub;
      });
    });

    return <>{parts}</>;
  };

  return (
    <div className="flex h-screen w-screen bg-slate-50 overflow-hidden font-sans text-slate-800">
      {/* --- SIDEBAR --- */}
      <aside className="w-80 flex-shrink-0 bg-emerald-950 text-emerald-50 flex flex-col border-r border-emerald-900 shadow-xl z-10">
        {/* Brand Header */}
        <div className="p-5 border-b border-emerald-900/60 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                className="w-4.5 h-4.5 text-emerald-950"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9.813 15.904 9 21l8.982-11.825a.9.9 0 0 0-.715-1.442H14.1l.813-5.096L6 14.461a.9.9 0 0 0 .715 1.442H10.15l-.337 5.003Z"
                />
              </svg>
            </div>
            <div>
              <h1 className="font-extrabold text-base tracking-tight leading-none bg-gradient-to-r from-white to-emerald-200 bg-clip-text text-transparent">
                SparkCart
              </h1>
              <span className="text-[10px] text-emerald-400 font-semibold uppercase tracking-wider mt-1 block">
                Support Hub
              </span>
            </div>
          </div>

          <button
            onClick={handleCreateNewChat}
            disabled={isStreaming}
            title="Create New Chat"
            className="w-8 h-8 rounded-lg bg-emerald-800 hover:bg-emerald-700 border border-emerald-700/50 flex items-center justify-center transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth="2.5"
              stroke="currentColor"
              className="w-4 h-4"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
          </button>
        </div>

        {/* Sessions Scrollable Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <div className="text-[10px] uppercase font-bold tracking-widest text-emerald-400/75 px-2 mb-2">
            Conversation History
          </div>

          {sessions.length === 0 ? (
            <div className="text-center py-6 text-emerald-300/50 text-xs italic">
              No sessions active. Click '+' above to start!
            </div>
          ) : (
            sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              const isEditing = session.id === editingSessionId;

              return (
                <div
                  key={session.id}
                  onClick={() => !isEditing && setActiveSessionId(session.id)}
                  className={`group relative flex items-center justify-between p-3 rounded-xl cursor-pointer transition-all border ${
                    isActive
                      ? "bg-emerald-900 border-emerald-800 text-white shadow-sm"
                      : "bg-emerald-950/20 hover:bg-emerald-900/40 border-transparent text-emerald-100"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2"
                      stroke="currentColor"
                      className={`w-4 h-4 flex-shrink-0 ${
                        isActive ? "text-emerald-400" : "text-emerald-500/70"
                      }`}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"
                      />
                    </svg>

                    {isEditing ? (
                      <input
                        type="text"
                        value={editTitleInput}
                        onChange={(e) => setEditTitleInput(e.target.value)}
                        onBlur={() => saveSessionTitle(session.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") saveSessionTitle(session.id);
                          if (e.key === "Escape") setEditingSessionId(null);
                        }}
                        autoFocus
                        className="bg-emerald-950 text-white text-xs border border-emerald-500 px-1.5 py-0.5 rounded w-full outline-hidden"
                      />
                    ) : (
                      <div className="truncate text-xs font-semibold pr-4">
                        {session.title}
                      </div>
                    )}
                  </div>

                  {/* Actions (visible on hover) */}
                  {!isEditing && (
                    <div className="absolute right-2 opacity-0 group-hover:opacity-100 flex items-center gap-1 bg-gradient-to-l from-emerald-900 pl-4 py-1 rounded-r-xl transition-opacity">
                      <button
                        onClick={(e) => startEditingSession(session, e)}
                        title="Rename Chat"
                        className="text-emerald-300 hover:text-white p-1 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="w-3.5 h-3.5"
                        >
                          <path d="m2.695 14.762-1.262 3.155a.5.5 0 0 0 .65.65l3.155-1.262a4 4 0 0 0 1.343-.885L17.5 5.5a2.121 2.121 0 0 0-3-3L3.58 13.419a4 4 0 0 0-.885 1.343Z" />
                        </svg>
                      </button>
                      <button
                        onClick={(e) => handleDeleteSession(session.id, e)}
                        title="Delete Chat"
                        className="text-emerald-300 hover:text-rose-400 p-1 hover:bg-emerald-800 rounded transition-colors cursor-pointer"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="w-3.5 h-3.5"
                        >
                          <path
                            fillRule="evenodd"
                            d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.52.149.023a.75.75 0 0 0 .23-1.482A41.03 41.03 0 0 0 14 4.193V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4ZM8.58 7.72a.75.75 0 0 0-1.006.307l-.75 1.5a.75.75 0 1 0 1.342.67l.75-1.5a.75.75 0 0 0-.306-1.02Zm3.84 1.006a.75.75 0 1 0-1.34.673l.75 1.5a.75.75 0 1 0 1.34-.673l-.75-1.5Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Brand Slogan */}
        <div className="p-4 bg-emerald-950/75 border-t border-emerald-900/60 text-center text-[11px] text-emerald-400/80 font-medium">
          🌱 Certified Sustainable Business
        </div>
      </aside>

      {/* --- MAIN CHAT AREA --- */}
      <main className="flex-1 flex flex-col min-w-0 bg-slate-50 relative">
        {/* Main Header */}
        <header className="h-16 flex-shrink-0 bg-white border-b border-slate-200/80 flex items-center justify-between px-6 shadow-xs z-10">
          <div className="flex items-center gap-3">
            {/* Sparky's Avatar */}
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center relative shadow-xs">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-5.5 h-5.5 text-emerald-700 animate-pulse"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12A7.5 7.5 0 1 1 19.5 12h-15Z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9.75v3m0 0H9.75M12 12.75h2.25M12 12.75V15"
                />
              </svg>
              {/* Pulsing Status Dot */}
              <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 border-2 border-white"></span>
              </span>
            </div>

            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="font-bold text-sm text-slate-800">Sparky</h2>
                <span className="text-[10px] bg-emerald-50 border border-emerald-100 text-emerald-700 px-1.5 py-0.2 rounded font-semibold">
                  Eco-Assistant
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                Online • Resolves shipping, orders, and eco-policies
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Toggle Helper panel */}
            <button
              onClick={() => setIsHelpPanelOpen(!isHelpPanelOpen)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-lg border transition-all flex items-center gap-1.5 cursor-pointer ${
                isHelpPanelOpen
                  ? "bg-emerald-50 text-emerald-700 border-emerald-100 hover:bg-emerald-100/50"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth="2"
                stroke="currentColor"
                className="w-4 h-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z"
                />
              </svg>
              {isHelpPanelOpen ? "Hide Test Panel" : "Show Test Panel"}
            </button>
          </div>
        </header>

        {/* Main Feed Container */}
        <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6">
          {isLoadingHistory ? (
            <div className="flex flex-col items-center justify-center h-full space-y-3">
              <div className="w-8 h-8 rounded-full border-3 border-emerald-600/30 border-t-emerald-600 animate-spin"></div>
              <span className="text-xs text-slate-500 font-medium">Retrieving conversation...</span>
            </div>
          ) : messages.length === 0 ? (
            /* --- EMPTY STATE WELCOME SCREEN --- */
            <div className="max-w-2xl mx-auto my-6 space-y-6">
              <div className="bg-white border border-slate-200/60 rounded-2xl p-6 shadow-xs text-center space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center mx-auto shadow-xs">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    className="w-10 h-10 text-emerald-700 animate-pulse"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12A7.5 7.5 0 1 1 19.5 12h-15Z"
                    />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 9.75v3m0 0H9.75M12 12.75h2.25M12 12.75V15"
                    />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg font-bold text-slate-800">
                    Hello, I'm Sparky!
                  </h3>
                  <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                    I am SparkCart's dedicated sustainable support assistant. I can help track your order, look up shipping options, check return policies, or coordinate support timings.
                  </p>
                </div>

                <div className="pt-2">
                  <span className="text-[11px] bg-emerald-50 border border-emerald-100 text-emerald-700 font-semibold px-2.5 py-1 rounded-full uppercase tracking-wider">
                    How SparkCart Works
                  </span>
                  <p className="text-xs text-slate-400 mt-2 italic">
                    We ethical-source sustainable decor & ensure packaging is 100% compostable.
                  </p>
                </div>
              </div>

              {/* Suggestions Grid */}
              <div className="space-y-2.5">
                <h4 className="text-[11px] font-extrabold uppercase text-slate-400 tracking-wider">
                  Quick-Inquiry Prompts
                </h4>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    {
                      title: "Check Order",
                      desc: "Where is my order ORD-12345?",
                      query: "Where is my order ORD-12345? My email is buyer@example.com",
                    },
                    {
                      title: "Shipping Options",
                      desc: "What are your shipping rates?",
                      query: "What are your shipping rates and speeds?",
                    },
                    {
                      title: "Returns Policy",
                      desc: "How do I return an item?",
                      query: "What is your return policy? Is it free?",
                    },
                    {
                      title: "Service Hours",
                      desc: "What are support hours?",
                      query: "When is your customer support open?",
                    },
                  ].map((s, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSuggestionClick(s.query)}
                      className="bg-white hover:bg-emerald-50/20 border border-slate-200/80 hover:border-emerald-200/60 p-4 rounded-xl text-left transition-all hover:shadow-xs group duration-200 cursor-pointer"
                    >
                      <div className="font-bold text-xs text-slate-800 group-hover:text-emerald-800 flex items-center justify-between">
                        <span>{s.title}</span>
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="w-4 h-4 opacity-0 group-hover:opacity-100 text-emerald-600 transition-opacity"
                        >
                          <path
                            fillRule="evenodd"
                            d="M3 10a.75.75 0 0 1 .75-.75h10.638L10.23 5.29a.75.75 0 1 1 1.04-1.08l5.5 5.25a.75.75 0 0 1 0 1.08l-5.5 5.25a.75.75 0 1 1-1.04-1.08l4.158-3.96H3.75A.75.75 0 0 1 3 10Z"
                            clipRule="evenodd"
                          />
                        </svg>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">{s.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* --- CONVERSATION STREAM FEED --- */
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg) => {
                const isUser = msg.role === "user";

                return (
                  <div
                    key={msg.id}
                    className={`flex items-start gap-4 ${isUser ? "flex-row-reverse" : "flex-row"}`}
                  >
                    {/* Message Icon */}
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 border shadow-xs ${
                        isUser
                          ? "bg-slate-800 border-slate-700 text-white"
                          : "bg-emerald-50 border-emerald-100 text-emerald-700"
                      }`}
                    >
                      {isUser ? (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 20 20"
                          fill="currentColor"
                          className="w-4.5 h-4.5"
                        >
                          <path d="M10 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.465 14.493a1.23 1.23 0 0 0 .41 1.412A9.957 9.957 0 0 0 10 18c2.31 0 4.438-.784 6.131-2.1.258-.2.385-.505.41-.812L16.71 13H3.29l.175 1.493Z" />
                        </svg>
                      ) : (
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                          strokeWidth="2"
                          stroke="currentColor"
                          className="w-4.5 h-4.5"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12A7.5 7.5 0 1 1 19.5 12h-15Z"
                          />
                        </svg>
                      )}
                    </div>

                    {/* Chat Bubble Body */}
                    <div className="flex flex-col max-w-[75%] space-y-1.5">
                      <div
                        className={`px-4.5 py-3.5 rounded-2xl border shadow-2xs ${
                          isUser
                            ? "bg-slate-800 border-slate-700 text-white rounded-tr-none"
                            : "bg-white border-slate-200/70 text-slate-800 rounded-tl-none"
                        }`}
                      >
                        {/* Text Render */}
                        {isUser ? (
                          <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                        ) : (
                          <div className="space-y-1">{renderMarkdown(msg.content)}</div>
                        )}

                        {/* Real-Time Tool Actions (Only for Assistant bubbles) */}
                        {!isUser && msg.toolCalls && msg.toolCalls.length > 0 && (
                          <div className="mt-4 border-t border-slate-100 pt-3 space-y-2">
                            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                              <span className="relative flex h-1.5 w-1.5">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                              </span>
                              Agent Action Log
                            </div>

                            <div className="space-y-1.5">
                              {msg.toolCalls.map((tc) => {
                                const isRunning = tc.status === "running";
                                const isSuccess = tc.status === "success";

                                return (
                                  <div
                                    key={tc.toolCallId}
                                    className={`p-2.5 rounded-lg border text-xs flex items-start gap-2.5 transition-colors ${
                                      isRunning
                                        ? "bg-amber-50/50 border-amber-100 text-amber-800"
                                        : "bg-emerald-50/30 border-emerald-100 text-emerald-800"
                                    }`}
                                  >
                                    <div className="mt-0.5 flex-shrink-0">
                                      {isRunning ? (
                                        <div className="w-3.5 h-3.5 border-2 border-amber-600/30 border-t-amber-600 rounded-full animate-spin"></div>
                                      ) : (
                                        <svg
                                          xmlns="http://www.w3.org/2000/svg"
                                          viewBox="0 0 20 20"
                                          fill="currentColor"
                                          className="w-4 h-4 text-emerald-600"
                                        >
                                          <path
                                            fillRule="evenodd"
                                            d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                                            clipRule="evenodd"
                                          />
                                        </svg>
                                      )}
                                    </div>

                                    <div className="space-y-1 flex-1">
                                      <div className="font-semibold">
                                        {tc.name === "get_store_policy" ? (
                                          <span>
                                            Retrieving store policy for topic:{" "}
                                            <code className="bg-amber-100/50 px-1 py-0.2 rounded text-amber-900 font-mono text-[10px]">
                                              {tc.args.topic}
                                            </code>
                                          </span>
                                        ) : tc.name === "check_order_status" ? (
                                          <span>
                                            Querying database for order:{" "}
                                            <code className="bg-amber-100/50 px-1 py-0.2 rounded text-amber-900 font-mono text-[10px]">
                                              {tc.args.orderId}
                                            </code>
                                          </span>
                                        ) : (
                                          <span>Running tool "{tc.name}"</span>
                                        )}
                                      </div>

                                      {/* Expanded Details upon Success */}
                                      {isSuccess && tc.result && (
                                        <div className="mt-1 text-[11px] text-slate-500 bg-white/70 p-2 rounded-md border border-emerald-50/50 font-mono max-h-32 overflow-y-auto">
                                          {typeof tc.result === "string" ? (
                                            tc.result
                                          ) : (
                                            <pre className="whitespace-pre-wrap text-[10px] leading-relaxed">
                                              {JSON.stringify(tc.result, null, 2)}
                                            </pre>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Message Meta-Info */}
                      <div
                        className={`text-[10px] text-slate-400 font-medium px-1.5 ${
                          isUser ? "text-right" : "text-left"
                        }`}
                      >
                        {isUser ? "You" : "Sparky"} • {msg.timestamp}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Streaming Pulsing Typing Indicator */}
              {isStreaming &&
                messages[messages.length - 1]?.role !== "assistant" && (
                  <div className="flex items-start gap-4">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 border border-emerald-100 bg-emerald-50 text-emerald-700 shadow-xs">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth="2"
                        stroke="currentColor"
                        className="w-4.5 h-4.5"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12A7.5 7.5 0 1 1 19.5 12h-15Z"
                        />
                      </svg>
                    </div>
                    <div className="bg-white border border-slate-200/70 text-slate-800 px-4.5 py-3.5 rounded-2xl rounded-tl-none shadow-2xs flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: "0ms" }}></span>
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: "150ms" }}></span>
                      <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: "300ms" }}></span>
                    </div>
                  </div>
                )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Global Network/Server Error Toast banner */}
        {errorMsg && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-rose-50 border border-rose-100 text-rose-800 px-4.5 py-2.5 rounded-xl text-xs flex items-center gap-2.5 shadow-md z-20 max-w-md animate-fade-in-down">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-4 h-4 text-rose-500 flex-shrink-0"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM8.28 7.22a.75.75 0 0 0-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 1 0 1.06 1.06L10 11.06l1.72 1.72a.75.75 0 1 0 1.06-1.06L11.06 10l1.72-1.72a.75.75 0 0 0-1.06-1.06L10 8.94 8.28 7.22z"
                clipRule="evenodd"
              />
            </svg>
            <div className="flex-1">
              <span className="font-bold">Error encountered:</span> {errorMsg}
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-rose-500 hover:text-rose-800 cursor-pointer"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4.5 h-4.5"
              >
                <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>
        )}

        {/* --- INPUT PANEL --- */}
        <div className="p-6 bg-white border-t border-slate-200/80 shadow-md">
          <div className="max-w-3xl mx-auto">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="relative flex items-end gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-2 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500 transition-all shadow-2xs"
            >
              {/* Textarea */}
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={10000}
                placeholder={
                  isStreaming
                    ? "Waiting for Sparky to wrap up..."
                    : "Ask about shipping, check order (ORD-12345), store hours..."
                }
                disabled={isStreaming}
                className="flex-1 max-h-48 resize-none bg-transparent border-0 outline-hidden py-2 px-3 text-sm text-slate-800 placeholder-slate-400 focus:ring-0 leading-relaxed disabled:opacity-60"
              />

              {/* Control Buttons */}
              <div className="flex items-center gap-2 flex-shrink-0 self-end pr-1">
                {isStreaming ? (
                  /* Abort/Cancel Button */
                  <button
                    type="button"
                    onClick={handleAbortStreaming}
                    className="h-9 px-4.5 text-xs font-bold text-rose-600 hover:text-white border border-rose-200 hover:bg-rose-500 hover:border-rose-500 rounded-xl flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer animate-pulse"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth="2.5"
                      stroke="currentColor"
                      className="w-4 h-4 animate-spin"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z"
                      />
                    </svg>
                    Stop Generating
                  </button>
                ) : (
                  /* Standard Send Button */
                  <button
                    type="submit"
                    disabled={!input.trim()}
                    className="h-9 w-9 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white flex items-center justify-center transition-colors shadow-sm disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-4.5 h-4.5"
                    >
                      <path d="M3.105 2.288a.75.75 0 0 0-.826.95l1.414 4.925A1.5 1.5 0 0 0 5.135 9.25h6.115a.75.75 0 0 1 0 1.5H5.135a1.5 1.5 0 0 0-1.442 1.087l-1.414 4.926a.75.75 0 0 0 .826.95 28.896 28.896 0 0 0 15.293-7.154.75.75 0 0 0 0-1.115A28.897 28.897 0 0 0 3.105 2.288Z" />
                    </svg>
                  </button>
                )}
              </div>
            </form>

            <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium px-2 mt-2">
              <span className="flex items-center gap-1.5">
                {input.length > 0 && (
                  <span className={`font-semibold px-1.5 py-0.5 rounded-md border text-[10px] ${
                    input.length > 1000
                      ? "bg-red-50 text-red-600 border-red-200 animate-pulse"
                      : input.length >= 850
                      ? "bg-amber-50 text-amber-600 border-amber-200"
                      : "bg-slate-50 text-slate-500 border-slate-200"
                  }`}>
                    {input.length} {input.length > 1000 ? "(will be truncated)" : "/ 1000"}
                  </span>
                )}
                <span>Standard replies powered by gemini-2.5-flash API • Sparky v1.0</span>
              </span>
              <span className="flex items-center gap-1">
                🔒 SSL Encrypted Session
              </span>
            </div>
          </div>
        </div>
      </main>

      {/* --- TEST CONTROL PANEL (RIGHT COLLAPSIBLE SIDEBAR) --- */}
      {isHelpPanelOpen && (
        <aside className="w-80 flex-shrink-0 bg-white border-l border-slate-200 flex flex-col shadow-xl z-10 transition-all animate-fade-in-right">
          {/* Header */}
          <div className="p-4 border-b border-slate-200/80 bg-slate-50/50 flex items-center justify-between">
            <h3 className="font-bold text-xs uppercase tracking-widest text-slate-500">
              Test Support Panel
            </h3>
            <button
              onClick={() => setIsHelpPanelOpen(false)}
              className="text-slate-400 hover:text-slate-600 p-1 hover:bg-slate-100 rounded transition-colors cursor-pointer"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4.5 h-4.5"
              >
                <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Store Information */}
            <div className="space-y-2">
              <h4 className="text-[11px] uppercase font-bold tracking-wider text-slate-400">
                SparkCart Store Overview
              </h4>
              <div className="bg-emerald-50/30 border border-emerald-100/60 rounded-xl p-3 text-xs leading-relaxed text-slate-600">
                Premium eco-friendly merchant supplying sustainable home, zero-waste, and kitchen wares.
                <div className="mt-2 text-[10px] text-emerald-700 font-semibold">
                  📧 support@sparkcart.com
                  <br />
                  📞 1-800-555-0199
                  <br />
                  🕒 Mon-Fri 9AM-6PM EST
                </div>
              </div>
            </div>

            {/* Mock Database Orders */}
            <div className="space-y-2.5">
              <h4 className="text-[11px] uppercase font-bold tracking-wider text-slate-400">
                Mock Orders (DB Seed)
              </h4>
              <p className="text-[11px] text-slate-400 italic">
                Click any order ID below to load and run status tracking:
              </p>

              <div className="space-y-2">
                {[
                  {
                    id: "ORD-12345",
                    status: "Shipped",
                    email: "alice@example.com",
                    items: "Eco Cutting Board",
                  },
                  {
                    id: "ORD-54321",
                    status: "Processing",
                    email: "bob@example.com",
                    items: "Produce Bags x3",
                  },
                  {
                    id: "ORD-99999",
                    status: "Delivered",
                    email: "charlie@example.com",
                    items: "Stainless Bento Box",
                  },
                ].map((ord) => (
                  <button
                    key={ord.id}
                    onClick={() =>
                      handleSuggestionClick(
                        `Track order ${ord.id} for email ${ord.email}`
                      )
                    }
                    className="w-full text-left bg-slate-50 hover:bg-emerald-50/30 border border-slate-200/80 hover:border-emerald-200/60 p-3 rounded-xl transition-all group cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <code className="font-mono text-xs font-bold text-slate-700 group-hover:text-emerald-800">
                        {ord.id}
                      </code>
                      <span
                        className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-full ${
                          ord.status === "Delivered"
                            ? "bg-emerald-50 border border-emerald-100 text-emerald-700"
                            : ord.status === "Shipped"
                            ? "bg-blue-50 border border-blue-100 text-blue-700"
                            : "bg-amber-50 border border-amber-100 text-amber-700"
                        }`}
                      >
                        {ord.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-1 truncate">
                      {ord.items} • {ord.email}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Helpful Debug details */}
            <div className="space-y-2 bg-slate-50 border border-slate-200/50 rounded-xl p-3">
              <h4 className="text-[10px] uppercase font-bold tracking-wider text-slate-500">
                System Integration
              </h4>
              <ul className="text-[10px] text-slate-500 space-y-1.5 list-disc pl-3.5 mt-1">
                <li>
                  SSE stream endpoint connects directly to the Nest/Express backend loop.
                </li>
                <li>
                  Sends client abort signal (cancel fetch) which terminates DB and LLM generation.
                </li>
                <li>
                  Stores session list & mapped database Postgres conversation IDs in LocalStorage.
                </li>
              </ul>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
