import { useEffect, useMemo, useRef, useState } from "react";
import "./ChatWindow.styles.css";
import "./ChatWindow.layout.css";
import { ICE_SERVERS, MAX_FILE_SIZE_BYTES, THEMES } from "./chatConstants";
import {
  conversationIdFor,
  formatCallDuration,
  formatCallTime,
  formatDate,
  formatTime,
  getCallIcon,
  getCallStatusText,
  toDate,
} from "./chatFormatters";
import ChatHeader from "./ChatHeader";
import ChatToolbar from "./ChatToolbar";
import ChatCallPanels from "./ChatCallPanels";
import ChatMessages from "./ChatMessages";
import ChatComposer from "./ChatComposer";
import { headerOptionsHandlers } from "./header-options";
import {
  deleteChatMessageForEveryone,
  deleteChatMessageForMe,
  editChatMessage,
  sendChatMessage,
  toggleChatMessageFlag,
  fetchThreadMessages,
  fetchCallLogs,
  fetchSignals,
  deleteSignal as deleteSignalApi,
  markConversationSeen,
  updateConversationMeta,
  addConversationCallLog,
  addConversationMessage,
  addConversationSignal,
  clearConversationForUser,
} from "../../services/chatService";
import { uploadMedia, uploadEncryptedMedia } from "../../services/mediaService";
import { showToast } from "../../services/alertService";

// ─── Component ───────────────────────────────────────────────────────────────

const ChatWindow = ({
  authUser,
  profile,
  activeThreadType,
  selectedUser,
  selectedGroup,
  selectedChannel,
  conversations,
  allUsers,
  contacts,
  onUpdateConversation,   // ({ type, channel }) => void  — used for channel follow toggle
  onOpenGroupDetails,
  onOpenMobileSidebar,
  onLeaveGroup,
  onUpdateCallState,      // optional parent notification
  onSendCallSignal,       // optional parent notification
  onStopCallMedia,        // optional parent notification
  openCallLogsTick = 0,
}) => {
  // ── UI state ──────────────────────────────────────────────────────────────
  const [messages, setMessages]               = useState([]);
  const [messageInput, setMessageInput]       = useState("");
  const [chatSearch, setChatSearch]           = useState("");
  const [sendingAttachment, setSendingAttachment] = useState(false);
  const [uploadProgress, setUploadProgress]   = useState(0);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [forwardOpenFor, setForwardOpenFor]   = useState(null);
  const [replyTo, setReplyTo]                 = useState(null);
  const [replyTargetUser, setReplyTargetUser] = useState(null);
  const [imagePreview, setImagePreview]       = useState(null);
  const [statusText, setStatusText]           = useState("");
  const [showCallLogs, setShowCallLogs]       = useState(false);
  const [callLogs, setCallLogs]               = useState([]);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [showContactProfile, setShowContactProfile] = useState(false);

  // ── Call state ────────────────────────────────────────────────────────────
  const [localCallStream, setLocalCallStream]   = useState(null);
  const [remoteCallStream, setRemoteCallStream] = useState(null);
  const [incomingOffer, setIncomingOffer]       = useState(null);
  const [isMuted, setIsMuted]                   = useState(false);
  const [isVideoOff, setIsVideoOff]             = useState(false);
  const [callDurationSec, setCallDurationSec]   = useState(0);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const typingTimeoutRef          = useRef(null);
  const peerConnectionRef         = useRef(null);
  const localVideoRef             = useRef(null);
  const remoteVideoRef            = useRef(null);
  const messagesEndRef            = useRef(null);
  const messageAreaRef            = useRef(null);
  const shouldAutoScrollRef       = useRef(true);
  const activeThreadKeyRef        = useRef("");
  const composerRef               = useRef(null);
  const callDurationIntervalRef   = useRef(null);
  const stopCallMediaRef          = useRef(null);
  const setCallStateRef           = useRef(null);

  // FIX #1 — ICE candidate buffer. Candidates arriving before setRemoteDescription
  // is called are buffered here and flushed once the remote desc is applied.
  const pendingIceCandidatesRef   = useRef([]);
  const hasRemoteDescRef          = useRef(false);

  // FIX #2 — Always-current selectedCall ref so event handlers don't capture stale state.
  const selectedCallRef           = useRef(null);
  const callSignalingReadyRef     = useRef(false);
  const pendingCallSignalsRef     = useRef([]);

  // ── Derived values ────────────────────────────────────────────────────────
  const selectedConversationId = useMemo(() => {
    if (activeThreadType === "direct" && authUser?.uid && selectedUser?.uid) {
      return conversationIdFor(authUser.uid, selectedUser.uid);
    }
    return "";
  }, [activeThreadType, authUser?.uid, selectedUser?.uid]);

  const selectedConversation = useMemo(() => {
    if (activeThreadType === "direct" && selectedConversationId) {
      return conversations[selectedConversationId] || null;
    }
    return null;
  }, [activeThreadType, selectedConversationId, conversations]);

  const usersById = useMemo(() => {
    const map = new Map(allUsers.map((user) => [user.uid, user]));
    if (authUser?.uid) {
      map.set(authUser.uid, {
        uid: authUser.uid,
        displayName: profile?.displayName || authUser.displayName || authUser.email?.split("@")[0] || "You",
        email: profile?.email || authUser.email || "",
        phoneNumber: profile?.phoneNumber || "",
        photoURL: profile?.photoURL || authUser.photoURL || "",
      });
    }
    return map;
  }, [allUsers, authUser, profile]);

  const selectedTheme       = selectedConversation?.themeBy?.[authUser?.uid] || "default";
  const selectedPartnerTyping = selectedConversation?.typing?.[selectedUser?.uid] || false;
  const selectedMuted       = selectedConversation?.mutedBy?.[authUser?.uid] || false;
  const selectedCall        = selectedConversation?.callState || null;
  const activeThread        = activeThreadType === "direct" ? selectedUser : activeThreadType === "group" ? selectedGroup : selectedChannel;
  const activeThreadName    = activeThreadType === "direct" ? selectedUser?.displayName : activeThreadType === "group" ? selectedGroup?.name : selectedChannel?.name;


  // Keep ref in sync so WebRTC event handlers always see current call state
  useEffect(() => { selectedCallRef.current = selectedCall; }, [selectedCall]);

  useEffect(() => { if (statusText) showToast(statusText); }, [statusText]);
  useEffect(() => {
    if (!openCallLogsTick) return;
    setShowCallLogs(true);
  }, [openCallLogsTick]);

  const visibleMessages = useMemo(() => {
    const v = chatSearch.trim().toLowerCase();
    if (!v) return messages;
    return messages.filter((m) => (m.text || "").toLowerCase().includes(v));
  }, [messages, chatSearch]);

  // ── Video element wiring ──────────────────────────────────────────────────
  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localCallStream || null;
  }, [localCallStream]);

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteCallStream || null;
  }, [remoteCallStream]);

  // ── Scroll behavior ───────────────────────────────────────────────────────
  const handleMessagesScroll = () => {
    const area = messageAreaRef.current;
    if (!area) return;
    const distanceFromBottom = area.scrollHeight - (area.scrollTop + area.clientHeight);
    shouldAutoScrollRef.current = distanceFromBottom <= 80;
  };

  useEffect(() => {
    const threadKey = `${activeThreadType}:${selectedConversationId || selectedGroup?.id || selectedChannel?.id || ""}`;
    if (activeThreadKeyRef.current !== threadKey) {
      activeThreadKeyRef.current = threadKey;
      shouldAutoScrollRef.current = true;
      messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
      return;
    }

    if (shouldAutoScrollRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, activeThreadType, selectedConversationId, selectedGroup?.id, selectedChannel?.id]);

  // ── Cleanup on unmount ────────────────────────────────────────────────────
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => stopCallMedia(), []);

  // ── Call duration timer ───────────────────────────────────────────────────
  useEffect(() => {
    if (selectedCall?.status === "active") {
      const startTime = toDate(selectedCall.startedAt) || new Date();
      callDurationIntervalRef.current = setInterval(() => {
        setCallDurationSec(Math.floor((Date.now() - startTime.getTime()) / 1000));
      }, 1000);
    } else {
      clearInterval(callDurationIntervalRef.current);
      callDurationIntervalRef.current = null;
      setCallDurationSec(0);
    }
    return () => clearInterval(callDurationIntervalRef.current);
  }, [selectedCall?.status, selectedCall?.startedAt]);

  // ── Messages polling — direct ───────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid || !selectedUser?.uid || activeThreadType !== "direct" || !selectedConversationId) return undefined;

    let alive = true;
    let inFlight = false;
    const run = async () => {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const { messages: next = [] } = await fetchThreadMessages("direct", selectedConversationId, authUser.uid);
        if (!alive) return;
        setMessages(next);
        if (next.some((m) => m.receiverId === authUser.uid && !(m.readBy || []).includes(authUser.uid))) {
          await markConversationSeen(selectedConversationId, authUser.uid);
        }
      } catch (error) {
        console.error("direct polling error", error);
      } finally {
        inFlight = false;
      }
    };

    run();
    const timer = setInterval(run, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authUser?.uid, selectedUser?.uid, activeThreadType, selectedConversationId]);

  // ── Messages polling — group ────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid || !selectedGroup?.id || activeThreadType !== "group") return undefined;
    let alive = true;
    let inFlight = false;
    const run = async () => {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const { messages: next = [] } = await fetchThreadMessages("group", selectedGroup.id, authUser.uid);
        if (alive) setMessages(next);
      } catch (error) {
        console.error("group polling error", error);
      } finally {
        inFlight = false;
      }
    };
    run();
    const timer = setInterval(run, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authUser?.uid, selectedGroup?.id, activeThreadType]);

  // ── Messages polling — channel ──────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid || !selectedChannel?.id || activeThreadType !== "channel") return undefined;
    let alive = true;
    let inFlight = false;
    const run = async () => {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const { messages: next = [] } = await fetchThreadMessages("channel", selectedChannel.id, authUser.uid);
        if (alive) setMessages(next);
      } catch (error) {
        console.error("channel polling error", error);
      } finally {
        inFlight = false;
      }
    };
    run();
    const timer = setInterval(run, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authUser?.uid, selectedChannel?.id, activeThreadType]);

  // ── Call logs polling ───────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid || !selectedConversationId) return undefined;
    let alive = true;
    let inFlight = false;
    const run = async () => {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const { logs = [] } = await fetchCallLogs(selectedConversationId);
        if (alive) setCallLogs(logs);
      } catch (error) {
        console.error("call log polling error", error);
      } finally {
        inFlight = false;
      }
    };
    run();
    const timer = setInterval(run, 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authUser?.uid, selectedConversationId]);

  // ── Call signals polling ─────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid || !selectedConversationId) return undefined;

    let alive = true;
    let inFlight = false;
    const run = async () => {
      if (!alive || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const { signals = [] } = await fetchSignals(selectedConversationId, authUser.uid);
        for (const signal of signals) {
          if (!alive) return;
          try {
            if (signal.type === "offer") {
              setIncomingOffer(signal.sdp);
            } else if (signal.type === "answer" && peerConnectionRef.current) {
              await applyRemoteDescription(peerConnectionRef.current, signal.sdp);
              const currentCall = selectedCallRef.current;
              if (currentCall?.status !== "active") {
                  await setCallStateRef.current?.({
                  ...currentCall,
                  status: "active",
                  startedAt: currentCall?.startedAt || new Date().toISOString(),
                });
              }
            } else if ((signal.type === "candidate" || signal.type === "ice") && peerConnectionRef.current) {
              const candidate = new RTCIceCandidate(signal.candidate);
              if (!hasRemoteDescRef.current) {
                pendingIceCandidatesRef.current.push(candidate);
              } else {
                await peerConnectionRef.current.addIceCandidate(candidate).catch(() => {});
              }
            } else if (signal.type === "hangup") {
              await setCallStateRef.current?.({
                status: "ended",
                endedAt: new Date().toISOString(),
                endedBy: signal.from,
                reason: signal.reason || "hangup",
              });
              stopCallMediaRef.current?.();
            }
          } finally {
            await deleteSignalApi(selectedConversationId, signal.id).catch(() => {});
          }
        }
      } catch (error) {
        console.error("signal polling error", error);
      } finally {
        inFlight = false;
      }
    };

    run();
    const timer = setInterval(run, 1200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authUser?.uid, selectedConversationId]);

  // ── Call helpers ──────────────────────────────────────────────────────────
  // ═════════════════════════════════════════════════════════════════════════

  /**
   * FIX: Apply remote description then flush any ICE candidates that arrived
   * before the description was ready.
   */
  const applyRemoteDescription = async (pc, sdp) => {
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    hasRemoteDescRef.current = true;

    const pending = [...pendingIceCandidatesRef.current];
    pendingIceCandidatesRef.current = [];
    for (const candidate of pending) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        console.warn("Buffered ICE flush error:", e);
      }
    }
  };

  function stopCallMedia() {
    // Reset ICE state
    hasRemoteDescRef.current        = false;
    pendingIceCandidatesRef.current = [];
    callSignalingReadyRef.current = false;
    pendingCallSignalsRef.current = [];

    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    setLocalCallStream((prev) => {
      prev?.getTracks().forEach((t) => { t.stop(); t.enabled = false; });
      return null;
    });
    setRemoteCallStream((prev) => {
      prev?.getTracks().forEach((t) => { t.stop(); t.enabled = false; });
      return null;
    });
    setIncomingOffer(null);
    setIsMuted(false);
    setIsVideoOff(false);
    if (onStopCallMedia) onStopCallMedia();
  }

  /**
   * Save a call log entry AND a call message in the chat thread.
   * Called only by the party who explicitly ends the call (endCall).
   */
  const saveCallLogAndMessage = async (callData) => {
    if (!authUser?.uid || !selectedConversationId || !selectedUser?.uid) return;
    try {
      await updateConversationMeta(selectedConversationId, {
        participants: [authUser.uid, selectedUser.uid],
      });
      await addConversationCallLog(selectedConversationId, callData);
      await addConversationMessage(selectedConversationId, {
        type: "call",
        callType: callData.type,
        callStatus: callData.status,
        duration: callData.duration || 0,
        senderId: callData.callerId,
        receiverId: callData.receiverId,
        readBy: [authUser.uid],
      });
    } catch (e) {
      console.error("saveCallLogAndMessage error:", e);
    }
  };

  async function setCallState(nextCallState) {
    if (!authUser?.uid || !selectedConversationId) return;
    try {
      await updateConversationMeta(selectedConversationId, { callState: nextCallState });
      if (onUpdateCallState) onUpdateCallState(nextCallState);
    } catch (e) {
      console.error("setCallState error:", e);
    }
  }
  stopCallMediaRef.current = stopCallMedia;
  setCallStateRef.current = setCallState;

  const sendCallSignal = async (payload) => {
    if (!authUser?.uid || !selectedUser?.uid || !selectedConversationId) return;
    if (!callSignalingReadyRef.current && (payload.type === "ice" || payload.type === "candidate")) {
      pendingCallSignalsRef.current.push(payload);
      return true;
    }
    try {
      await addConversationSignal(selectedConversationId, {
        ...payload,
        from: authUser.uid,
        to: selectedUser.uid,
      });
      if (onSendCallSignal) onSendCallSignal(payload);
      return true;
    } catch (e) {
      console.error("sendCallSignal error:", e);
      setStatusText(e?.message || "Call signalling failed.");
      return false;
    }
  };

  const flushPendingCallSignals = async () => {
    callSignalingReadyRef.current = true;
    const pending = pendingCallSignalsRef.current.splice(0);
    for (const signal of pending) await sendCallSignal(signal);
  };

  const buildPeerConnection = (stream) => {
    const pc = new RTCPeerConnection(ICE_SERVERS);

    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.ontrack = (event) => {
      if (event.streams?.[0]) setRemoteCallStream(event.streams[0]);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendCallSignal({ type: "ice", candidate: event.candidate.toJSON() });
      }
    };

    // FIX: use the ref so the handler always sees current call state, not stale closure.
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === "disconnected" || state === "failed" || state === "closed") {
        endCall();
      }
    };

    peerConnectionRef.current = pc;
    return pc;
  };

  // ── Start call (caller) ───────────────────────────────────────────────────
  const startCall = async (type) => {
    if (!authUser?.uid || !selectedUser?.uid) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusText("Your browser does not support calling.");
      setTimeout(() => setStatusText(""), 3000);
      return;
    }

    try {
      callSignalingReadyRef.current = false;
      pendingCallSignalsRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === "video",
      });
      setLocalCallStream(stream);

      const pc     = buildPeerConnection(stream);
      const offer  = await pc.createOffer();
      await pc.setLocalDescription(offer);
      // NOTE: caller does NOT call applyRemoteDescription here — the remote desc
      // arrives later as an "answer" signal and is handled in the subscription.

      if (!await sendCallSignal({ type: "offer", sdp: offer })) throw new Error("Unable to start this call.");
      await flushPendingCallSignals();
      await setCallState({
        from:      authUser.uid,
        to:        selectedUser.uid,
        type,
        status:    "ringing",
        startedAt: new Date().toISOString(),
      });

      setStatusText(`Calling ${selectedUser.displayName}…`);
      setTimeout(() => setStatusText(""), 5000);
    } catch (error) {
      console.error("startCall error:", error);
      setStatusText(error?.message || "Unable to start call. Check mic/camera permissions.");
      setTimeout(() => setStatusText(""), 5000);
      localCallStream?.getTracks().forEach((t) => t.stop());
      setLocalCallStream(null);
    }
  };

  // ── Accept call (callee) ──────────────────────────────────────────────────
  const acceptCall = async () => {
    const currentCall = selectedCallRef.current;
    if (!currentCall || !incomingOffer) return;

    try {
      callSignalingReadyRef.current = false;
      pendingCallSignalsRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: currentCall.type === "video",
      });
      setLocalCallStream(stream);

      const pc = buildPeerConnection(stream);

      // FIX: applyRemoteDescription flushes any ICE candidates that arrived early.
      await applyRemoteDescription(pc, incomingOffer);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (!await sendCallSignal({ type: "answer", sdp: answer })) throw new Error("Unable to answer this call.");
      await flushPendingCallSignals();
      await setCallState({ ...currentCall, status: "active" });
      setIncomingOffer(null);
    } catch (error) {
      console.error("acceptCall error:", error);
      setStatusText(error?.message || "Unable to accept call.");
      setTimeout(() => setStatusText(""), 3000);
    }
  };

  // ── End call ──────────────────────────────────────────────────────────────
  const endCall = async () => {
    const currentCall = selectedCallRef.current;
    // Determine outcome
    let callStatus = "ended";
    if (currentCall?.status === "ringing") {
      callStatus = currentCall.from === authUser?.uid ? "cancelled" : "missed";
    } else if (currentCall?.status === "active") {
      callStatus = "completed";
    }

    const callData = {
      type:       currentCall?.type || "audio",
      direction:  currentCall?.from === authUser?.uid ? "outgoing" : "incoming",
      status:     callStatus,
      startedAt:  currentCall?.startedAt || null,
      endedAt:    new Date().toISOString(),
      duration:   callDurationSec,
      callerId:   currentCall?.from || authUser?.uid,
      receiverId: currentCall?.to || selectedUser?.uid,
    };

    // Save log + chat message (only this party saves the message; the other side
    // saves only a log in the hangup signal handler).
    if (currentCall) await saveCallLogAndMessage(callData);

    await sendCallSignal({ type: "hangup" });

    if (currentCall) {
      await setCallState({ ...currentCall, status: "ended" });
    }
    stopCallMedia();
  };

  // ── Mute / video toggle ───────────────────────────────────────────────────
  const toggleMute = () => {
    localCallStream?.getAudioTracks().forEach((t) => { t.enabled = !t.enabled; });
    setIsMuted((p) => !p);
  };

  const toggleVideo = () => {
    localCallStream?.getVideoTracks().forEach((t) => { t.enabled = !t.enabled; });
    setIsVideoOff((p) => !p);
  };

  // ═════════════════════════════════════════════════════════════════════════
  // ── Messaging helpers ─────────────────────────────────────────────────────
  // ═════════════════════════════════════════════════════════════════════════

  const uploadToStorage = async (path, file) => {
    if (!file) throw new Error("File missing.");
    if (file.size > MAX_FILE_SIZE_BYTES) throw new Error("File too large. Max 15 MB.");

    setUploadProgress(20);
    const [folder, objectId] = (path || "attachments").split("/");
    const uid = ["group", "channel", "group-attachments", "channel-attachments"].includes(folder)
      ? objectId
      : authUser?.uid || "unknown";
    const { url } = await uploadMedia({ uid, folder, file });
    setUploadProgress(100);
    setTimeout(() => setUploadProgress(0), 150);
    return url;
  };

  const updateTypingState = async (isTyping) => {
    if (!authUser?.uid || !selectedUser?.uid || activeThreadType !== "direct" || !selectedConversationId) return;
    try {
      await updateConversationMeta(selectedConversationId, { typing: { [authUser.uid]: isTyping } });
    } catch {}
  };

  const inferMessageTypeFromFile = (file) => {
    if (!file?.type) return "file";
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/")) return "video";
    if (file.type.startsWith("audio/")) return "audio";
    return "file";
  };

  const pushOptimisticMessage = ({ payload, threadType, targetOnline = false }) => {
    const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimisticMessage = {
      id: optimisticId,
      ...payload,
      senderId: authUser?.uid,
      senderName: profile?.displayName || "You",
      receiverId: threadType === "direct" ? selectedUser?.uid : undefined,
      createdAt: new Date().toISOString(),
      readBy: [authUser?.uid].filter(Boolean),
      deliveredTo: [authUser?.uid, ...(threadType === "direct" && targetOnline ? [selectedUser?.uid] : [])].filter(Boolean),
      _optimistic: true,
    };
    setMessages((prev) => [...prev, optimisticMessage]);
    return optimisticId;
  };

  const removeOptimisticMessage = (messageId) => {
    if (!messageId) return;
    setMessages((prev) => prev.filter((message) => message.id !== messageId));
  };

  const refreshActiveThreadMessages = async () => {
    try {
      if (activeThreadType === "direct" && selectedConversationId && authUser?.uid) {
        const { messages: next = [] } = await fetchThreadMessages("direct", selectedConversationId, authUser.uid);
        setMessages(next);
        return;
      }
      if (activeThreadType === "group" && selectedGroup?.id && authUser?.uid) {
        const { messages: next = [] } = await fetchThreadMessages("group", selectedGroup.id, authUser.uid);
        setMessages(next);
        return;
      }
      if (activeThreadType === "channel" && selectedChannel?.id && authUser?.uid) {
        const { messages: next = [] } = await fetchThreadMessages("channel", selectedChannel.id, authUser.uid);
        setMessages(next);
      }
    } catch {
      // Keep optimistic state if immediate refresh fails.
    }
  };

  // Backend domain endpoint handles persistence logic for direct/group/channel sends.
  const sendMessage = async ({ text = "", file = null, forwardedFrom = null } = {}) => {
    if (!authUser?.uid || !profile) {
      setStatusText("Database connection error");
      return false;
    }
    if (!text.trim() && !file) return false;
    const previousInput = messageInput;
    setMessageInput("");

    if (activeThreadType === "group" && selectedGroup) {
      let optimisticId = null;
      try {
        let payload = { text: text.trim(), type: "text" };
        if (file) {
          setSendingAttachment(true);
          try {
            const fileURL = await uploadToStorage(`group-attachments/${selectedGroup.id}`, file);
            payload = {
              type: inferMessageTypeFromFile(file),
              text: text.trim() || file.name,
              fileURL,
              fileName: file.name,
              fileSize: file.size,
              mimeType: file.type || null,
            };
          } catch (err) {
            setMessageInput(previousInput);
            setStatusText(err?.message || "Attachment upload failed.");
            setSendingAttachment(false);
            return false;
          } finally {
            setSendingAttachment(false);
          }
        }
        const messagePayload = {
          ...payload,
          ...(replyTo
            ? {
                replyTo: {
                  id: replyTo.id,
                  text: replyTo.text,
                  senderId: replyTo.senderId,
                  senderName: replyTo.senderName || usersById.get(replyTo.senderId)?.displayName || "Member",
                },
              }
            : {}),
        };
        optimisticId = pushOptimisticMessage({ payload: messagePayload, threadType: "group" });
        await sendChatMessage({
          threadType: "group",
          threadId: selectedGroup.id,
          actorUid: authUser.uid,
          actorName: profile.displayName,
          payload,
          replyTo: replyTo
            ? {
                id: replyTo.id,
                text: replyTo.text,
                senderId: replyTo.senderId,
                senderName: replyTo.senderName || usersById.get(replyTo.senderId)?.displayName || "Member",
              }
            : null,
        });
        setReplyTo(null);
        setReplyTargetUser(null);
        refreshActiveThreadMessages();
      } catch (e) {
        removeOptimisticMessage(optimisticId);
        setMessageInput(previousInput);
        setStatusText("Failed to send: " + e.message);
        return false;
      }
      return true;
    }

    if (activeThreadType === "channel" && selectedChannel) {
      if (selectedChannel.ownerId !== authUser.uid) {
        setStatusText("Only channel owner can publish posts.");
        return false;
      }
      let optimisticId = null;
      try {
        let payload = { text: text.trim(), type: "post" };
        if (file) {
          setSendingAttachment(true);
          try {
            const fileURL = await uploadToStorage(`channel-attachments/${selectedChannel.id}`, file);
            payload = {
              type: inferMessageTypeFromFile(file),
              text: text.trim() || file.name,
              fileURL,
              fileName: file.name,
              fileSize: file.size,
              mimeType: file.type || null,
            };
          } catch (err) {
            setMessageInput(previousInput);
            setStatusText(err?.message || "Attachment upload failed.");
            setSendingAttachment(false);
            return false;
          } finally {
            setSendingAttachment(false);
          }
        }
        optimisticId = pushOptimisticMessage({
          payload,
          threadType: "channel",
        });
        await sendChatMessage({
          threadType: "channel",
          threadId: selectedChannel.id,
          actorUid: authUser.uid,
          actorName: profile.displayName,
          payload,
        });
        setReplyTo(null);
        setReplyTargetUser(null);
        refreshActiveThreadMessages();
        setStatusText("Post published!");
        setTimeout(() => setStatusText(""), 2000);
      } catch (e) {
        removeOptimisticMessage(optimisticId);
        setMessageInput(previousInput);
        setStatusText("Failed to send post: " + e.message);
        return false;
      }
      return true;
    }

    if (activeThreadType === "direct") {
      if (!selectedUser?.uid || !selectedConversationId) {
        setStatusText("No conversation selected.");
        return false;
      }

      let payload = { type: "text", text: text.trim() };
      if (file) {
        setSendingAttachment(true);
        try {
          const attachment = await uploadEncryptedMedia({ uid: authUser.uid, conversationId: selectedConversationId, file });
          payload = {
            type: inferMessageTypeFromFile(file),
            text: text.trim() || file.name,
            ...attachment,
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type || null,
          };
        } catch (err) {
          setMessageInput(previousInput);
          setStatusText(err?.message || "Attachment upload failed.");
          setSendingAttachment(false);
          return false;
        } finally {
          setSendingAttachment(false);
        }
      }

      if (forwardedFrom) payload.forwardedFrom = forwardedFrom;
      const replyPayload = replyTo ? { id: replyTo.id, text: replyTo.text, senderId: replyTo.senderId } : null;
      const directSendBody = {
        threadType: "direct",
        threadId: selectedConversationId,
        actorUid: authUser.uid,
        actorName: profile.displayName,
        actorPhone: profile.phoneNumber || "",
        targetUid: selectedUser.uid,
        targetPhone: selectedUser.phoneNumber || "",
        isTargetOnline: Boolean(selectedUser?.isOnline),
        payload,
        replyTo: replyPayload,
      };

      let optimisticId = null;
      try {
        optimisticId = pushOptimisticMessage({
          payload: {
            ...payload,
            replyTo: replyPayload || undefined,
          },
          threadType: "direct",
          targetOnline: Boolean(selectedUser?.isOnline),
        });
        try {
          await sendChatMessage(directSendBody);
        } catch (error) {
          if (!/Contact encryption identity changed/i.test(error?.message || "")) throw error;
          // Key rotation is recoverable, but must never be accepted silently.
          // Put verification directly in the send flow and retry only after the
          // user compares and approves the current safety number.
          const trusted = await headerOptionsHandlers.safetyNumber({ selectedUser, setStatusText });
          if (!trusted) throw new Error("Contact identity verification was cancelled. Message was not sent.");
          await sendChatMessage(directSendBody);
        }
        setReplyTo(null);
        setReplyTargetUser(null);
        updateTypingState(false);
        setEditingMessageId(null);
        refreshActiveThreadMessages();
      } catch (e) {
        removeOptimisticMessage(optimisticId);
        setMessageInput(previousInput);
        console.error("sendMessage error:", e);
        setStatusText("Failed to send: " + e.message);
        setTimeout(() => setStatusText(""), 3000);
        return false;
      }
      return true;
    }

    return false;
  };

  const sendDirectMessageToUser = async ({ targetUser, payload }) => {
    if (!authUser || !profile || !targetUser || !payload) return;
    const conversationId = conversationIdFor(authUser.uid, targetUser.uid);
    await sendChatMessage({
      threadType: "direct",
      threadId: conversationId,
      actorUid: authUser.uid,
      actorName: profile.displayName,
      actorPhone: profile.phoneNumber || "",
      targetUid: targetUser.uid,
      targetPhone: targetUser.phoneNumber || "",
      isTargetOnline: Boolean(targetUser?.isOnline),
      payload,
    });
  };

  const forwardMessage = async (message, targetUid) => {
    if (!authUser?.uid || !targetUid) return;
    const targetUser = allUsers.find((u) => u.uid === targetUid);
    if (!targetUser) return;
    await sendDirectMessageToUser({
      targetUser,
      payload: {
        type: ["image", "video", "audio", "file"].includes(message.type) ? message.type : "text",
        text: message.text || message.fileName || "Forwarded message",
        fileURL: message.encryptedFileURL || message.fileURL || null,
        ...(message.fileEncryption ? { fileEncryption: message.fileEncryption } : {}),
        fileName: message.fileName || null,
        fileSize: message.fileSize || null,
        mimeType: message.mimeType || null,
        forwardedFrom: activeThreadName || "thread",
      },
    });
    setForwardOpenFor(null);
    setStatusText("✓ Message forwarded securely.");
  };

  const editMessage = async (msg) => {
    if (!authUser || msg.senderId !== authUser.uid) return;
    const newText = messageInput.trim();
    if (!newText) return;
    if (activeThreadType === "direct" && selectedConversationId) {
      await editChatMessage({ threadType: "direct", threadId: selectedConversationId, messageId: msg.id, text: newText,
        content: Object.fromEntries(['type', 'fileName', 'fileSize', 'mimeType', 'fileEncryption', 'replyTo', 'forwardedFrom'].filter((key) => msg[key] !== undefined).map((key) => [key, msg[key]]).concat(msg.fileURL ? [['fileURL', msg.encryptedFileURL || msg.fileURL]] : [])), actorUid: authUser.uid, targetUid: selectedUser?.uid || msg.receiverId });
    }
    if (activeThreadType === "group" && selectedGroup) {
      await editChatMessage({ threadType: "group", threadId: selectedGroup.id, messageId: msg.id, text: newText });
    }
    setMessages((prev) => prev.map((entry) => (
      entry.id === msg.id
        ? { ...entry, text: newText, editedAt: new Date().toISOString() }
        : entry
    )));
    setMessageInput("");
    setEditingMessageId(null);
    setStatusText("✓ Message edited.");
  };

  const deleteForMe = async (msg) => {
    if (!authUser) return;
    if (activeThreadType === "direct" && selectedConversationId) {
      await deleteChatMessageForMe({ threadType: "direct", threadId: selectedConversationId, messageId: msg.id, actorUid: authUser.uid });
    }
    if (activeThreadType === "group" && selectedGroup) {
      await deleteChatMessageForMe({ threadType: "group", threadId: selectedGroup.id, messageId: msg.id, actorUid: authUser.uid });
    }
  };

  const deleteForEveryone = async (msg) => {
    if (!authUser || msg.senderId !== authUser.uid) return;
    if (activeThreadType === "direct" && selectedConversationId) {
      await deleteChatMessageForEveryone({ threadType: "direct", threadId: selectedConversationId, messageId: msg.id });
    }
    if (activeThreadType === "group" && selectedGroup) {
      await deleteChatMessageForEveryone({ threadType: "group", threadId: selectedGroup.id, messageId: msg.id });
    }
  };

  const toggleMessageFlag = async (msg, key) => {
    if (!authUser) return;
    const alreadyFlagged = (msg[key] || []).includes(authUser.uid);
    if (activeThreadType === "direct" && selectedConversationId) {
      await toggleChatMessageFlag({
        threadType: "direct",
        threadId: selectedConversationId,
        messageId: msg.id,
        actorUid: authUser.uid,
        key,
        alreadyFlagged,
      });
    }
    if (activeThreadType === "group" && selectedGroup) {
      await toggleChatMessageFlag({
        threadType: "group",
        threadId: selectedGroup.id,
        messageId: msg.id,
        actorUid: authUser.uid,
        key,
        alreadyFlagged,
      });
    }
  };

  const replyPrivately = async (msg) => {
    if (!authUser || !profile || !msg.senderId || msg.senderId === authUser.uid) return;
    const targetUser = usersById.get(msg.senderId);
    if (!targetUser) {
      setStatusText("Could not find that member in contacts.");
      return;
    }
    const preview = msg.text || msg.fileName || "Message";
    await sendDirectMessageToUser({
      targetUser,
      payload: {
        type: "text",
        text: `Private reply to "${preview.slice(0, 60)}"`,
        forwardedFrom: `Group: ${selectedGroup?.name || "group"}`,
      },
    });
    setStatusText(`✓ Sent private reply to ${targetUser.displayName}.`);
  };

  const onMessageChange = async (value) => {
    setMessageInput(value);
    if (activeThreadType !== "direct") return;
    if (!value.trim()) { updateTypingState(false); return; }
    await updateTypingState(true);
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => updateTypingState(false), 1500);
  };

  const setMute = async () => {
    if (!authUser?.uid || !selectedConversationId) return;
    await updateConversationMeta(selectedConversationId, {
      mutedBy: { [authUser.uid]: !selectedMuted },
    }).catch(console.error);
  };

  const setTheme = async (theme) => {
    if (!authUser?.uid || !selectedConversationId) return;
    await updateConversationMeta(selectedConversationId, {
      themeBy: { [authUser.uid]: theme },
    }).catch(console.error);
  };

  const deleteChatHistory = async () => {
    if (!authUser?.uid || !selectedConversationId) return;
    if (!window.confirm("Clear this conversation's history?")) return;
    try {
      await clearConversationForUser(selectedConversationId, authUser.uid);
      setMessages([]);
      setStatusText("Conversation history cleared.");
      setTimeout(() => setStatusText(""), 3000);
    } catch (e) {
      console.error("deleteChatHistory error:", e);
      setStatusText("Failed to clear history.");
    }
  };

  const handleHeaderMenuAction = async (actionKey) => {
    const fn = headerOptionsHandlers[actionKey];
    if (!fn) return;
    try {
      await fn({
        selectedConversationId,
        selectedConversation,
        selectedUser,
        authUser,
        setShowCallLogs,
        setStatusText,
        setMute,
        deleteChatHistory,
        onOpenContactProfile: () => setShowContactProfile(true),
        onOpenMobileSidebar,
        navigatorObj: typeof navigator !== "undefined" ? navigator : null,
      });
    } catch {
      setStatusText("Action failed. Please try again.");
    }
  };

  const toggleFollowChannel = async (channel) => {
    if (!authUser?.uid || !channel) return;
    // Prefer parent handler if provided
    if (onUpdateConversation) {
      onUpdateConversation({ type: "toggleFollow", channel });
    }
  };

  // ═════════════════════════════════════════════════════════════════════════
  // ── Guards ────────────────────────────────────────────────────────────────
  // ═════════════════════════════════════════════════════════════════════════

  if (!activeThread) return null;

  // ═════════════════════════════════════════════════════════════════════════
  // ── Render ────────────────────────────────────────────────────────────────
  // ═════════════════════════════════════════════════════════════════════════

  return (
    <div className={`chat-window theme-${selectedTheme}`}>
      <ChatHeader
        onOpenContactProfile={() => setShowContactProfile(true)}
        onHeaderMenuAction={handleHeaderMenuAction}
        activeThreadType={activeThreadType}
        selectedUser={selectedUser}
        selectedGroup={selectedGroup}
        selectedChannel={selectedChannel}
        activeThreadName={activeThreadName}
        showCallLogs={showCallLogs}
        setShowCallLogs={setShowCallLogs}
        startCall={startCall}
        selectedMuted={selectedMuted}
        setMute={setMute}
        selectedTheme={selectedTheme}
        setTheme={setTheme}
        deleteChatHistory={deleteChatHistory}
        leaveGroup={onLeaveGroup}
        toggleFollowChannel={toggleFollowChannel}
        authUser={authUser}
        onOpenGroupDetails={onOpenGroupDetails}
        onOpenMobileSidebar={onOpenMobileSidebar}
        themes={THEMES}
      />

      <ChatToolbar chatSearch={chatSearch} setChatSearch={setChatSearch} threadType={activeThreadType} />

      <ChatCallPanels
        showCallLogs={showCallLogs}
        activeThreadType={activeThreadType}
        callLogs={callLogs}
        setShowCallLogs={setShowCallLogs}
        getCallIcon={getCallIcon}
        getCallStatusText={getCallStatusText}
        formatCallTime={formatCallTime}
        startCall={startCall}
        selectedCall={selectedCall}
        authUser={authUser}
        selectedUser={selectedUser}
        formatCallDuration={formatCallDuration}
        callDurationSec={callDurationSec}
        acceptCall={acceptCall}
        endCall={endCall}
        toggleMute={toggleMute}
        isMuted={isMuted}
        toggleVideo={toggleVideo}
        isVideoOff={isVideoOff}
        localCallStream={localCallStream}
        remoteCallStream={remoteCallStream}
        remoteVideoRef={remoteVideoRef}
        localVideoRef={localVideoRef}
      />

      <ChatMessages
        visibleMessages={visibleMessages}
        authUser={authUser}
        selectedUser={selectedUser}
        activeThreadType={activeThreadType}
        formatDate={formatDate}
        formatTime={formatTime}
        formatCallDuration={formatCallDuration}
        startCall={startCall}
        activeThreadName={activeThreadName}
        usersById={usersById}
        setImagePreview={setImagePreview}
        setReplyTo={setReplyTo}
        setReplyTargetUser={setReplyTargetUser}
        replyPrivately={replyPrivately}
        setForwardOpenFor={setForwardOpenFor}
        forwardOpenFor={forwardOpenFor}
        deleteForEveryone={deleteForEveryone}
        deleteForMe={deleteForMe}
        toggleMessageFlag={toggleMessageFlag}
        contacts={contacts}
        forwardMessage={forwardMessage}
        messagesEndRef={messagesEndRef}
        messageAreaRef={messageAreaRef}
        onMessagesScroll={handleMessagesScroll}
        setMessageInput={setMessageInput}
        setEditingMessageId={setEditingMessageId}
      />



      {showContactProfile && activeThreadType === "direct" && selectedUser && (
        <div className="qx-contact-profile-overlay" onClick={() => setShowContactProfile(false)}>
          <div className="qx-contact-profile-card" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="qx-contact-profile-close" onClick={() => setShowContactProfile(false)}>✕</button>
            <div className="qx-contact-profile-head">
              {selectedUser.photoURL ? (
                <img src={selectedUser.photoURL} alt={selectedUser.displayName || "User"} />
              ) : (
                <div className="qx-contact-profile-fallback">{(selectedUser.displayName || "U").charAt(0).toUpperCase()}</div>
              )}
              <h3>{selectedUser.displayName || "User"}</h3>
              <p>{selectedUser.isOnline ? "Online" : "Offline"}</p>
            </div>
            <div className="qx-contact-profile-grid">
              <div><span>Phone</span><strong>{selectedUser.phoneNumber || "Not shared"}</strong></div>
              <div><span>Email</span><strong>{selectedUser.email || "Not shared"}</strong></div>
              <div><span>Security</span><strong>End-to-end encrypted</strong></div>
            </div>
          </div>
        </div>
      )}

      <ChatComposer
        activeThreadType={activeThreadType}
        selectedPartnerTyping={selectedPartnerTyping}
        selectedUser={selectedUser}
        replyTo={replyTo}
        authUser={authUser}
        replyTargetUser={replyTargetUser}
        activeThreadName={activeThreadName}
        setReplyTo={setReplyTo}
        setReplyTargetUser={setReplyTargetUser}
        composerRef={composerRef}
        setShowEmojiPicker={setShowEmojiPicker}
        showEmojiPicker={showEmojiPicker}
        messageInput={messageInput}
        onMessageChange={onMessageChange}
        editingMessageId={editingMessageId}
        messages={messages}
        editMessage={editMessage}
        sendMessage={sendMessage}
        sendingAttachment={sendingAttachment}
        uploadProgress={uploadProgress}
        imagePreview={imagePreview}
        setImagePreview={setImagePreview}
        statusText={statusText}
        setStatusText={setStatusText}
      />
    </div>
  );
};

export default ChatWindow;
