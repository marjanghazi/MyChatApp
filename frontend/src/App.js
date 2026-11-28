import { useEffect, useMemo, useRef, useState } from "react";
import {
  createUserWithEmailAndPassword,
  ensureEncryptionIdentity,
  finishIdentitySetup,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "./services/authService";
import {
  exportIdentityVaultBackup,
  hasStoredIdentity,
  importIdentityVaultBackup,
  isIdentityVaultUnlocked,
  lockIdentityVault,
  unlockIdentityVault,
} from "./services/e2eeService";
import CreateGroupModal   from "./components/community/CreateGroupModal";
import CreateChannelModal from "./components/community/CreateChannelModal";
import GroupDetailsPage from "./components/community/GroupDetailsPage";
import {
  addGroupMemberApi,
  createChannel,
  createGroup,
  followChannel,
  leaveGroupApi,
  removeGroupMemberApi,
  toggleGroupAdminApi,
  updateGroupProfileApi,
  unfollowChannel,
} from "./services/communityService";
import {
  addContactByPhoneApi,
  fetchUserProfile,
  setPresence,
  updateUserProfile,
  updateMyPhoneNumber,
} from "./services/userService";
import { uploadMedia } from "./services/mediaService";
import { showToast } from "./services/alertService";
import { fetchChannels, fetchConversations, fetchGroups, fetchUsers, hydrateConversationPreviews, markDelivered } from "./services/threadService";
import "./App.css";
import PublicHomePage from "./pages/PublicHomePage";
import AuthPage       from "./pages/AuthPage";
import Sidebar        from "./components/Sidebar";
import ChatWindow     from "./components/chatwindow/ChatWindow";
import ProfileKeyInspector from "./components/crypto/ProfileKeyInspector";

const AUTH_ERROR_MESSAGES = {
  "auth/invalid-email": "Please enter a valid email address.",
  "auth/user-not-found": "No account found for this email. Please register first.",
  "auth/wrong-password": "Incorrect password. Please try again.",
  "auth/invalid-credential": "Email or password is incorrect.",
  "auth/email-already-in-use": "This email is already in use. Please sign in instead.",
  "auth/weak-password": "Password is too weak. Use at least 6 characters.",
  "auth/too-many-requests": "Too many attempts. Please wait a moment and try again.",
  "auth/network-request-failed": "Network issue detected. Please check your connection.",
};

const getAuthErrorMessage = (error) => {
  if (!error) return "Unable to complete request.";
  if (error.message?.includes("phone number is already linked")) return error.message;
  return AUTH_ERROR_MESSAGES[error.code] || error.message || "Unable to complete request.";
};

const isPageHidden = () => typeof document !== "undefined" && document.hidden;
function App() {
  const [appTheme, setAppTheme] = useState(() => {
    const saved = localStorage.getItem("appTheme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
  });

  const [authUser,          setAuthUser]          = useState(null);
  const [authReady,         setAuthReady]         = useState(false);
  const [profile,           setProfile]           = useState(null);
  const [authMode,          setAuthMode]          = useState("login");
  const [publicView,        setPublicView]        = useState("home");
  const [authForm,          setAuthForm]          = useState({ displayName: "", phoneNumber: "", email: "", password: "" });
  const [authLoading,       setAuthLoading]       = useState(false);
  const [authError,         setAuthError]         = useState("");
  const [vaultLocked,       setVaultLocked]       = useState(false);
  const [vaultPassword,     setVaultPassword]     = useState("");
  const [vaultUnlockError,  setVaultUnlockError]  = useState("");
  const [vaultUnlocking,    setVaultUnlocking]    = useState(false);
  const [identitySetupRequired, setIdentitySetupRequired] = useState(false);
  const [allUsers,          setAllUsers]          = useState([]);
  const [conversations,     setConversations]     = useState({});
  const [selectedUser,      setSelectedUser]      = useState(null);
  const [selectedGroup,     setSelectedGroup]     = useState(null);
  const [selectedChannel,   setSelectedChannel]   = useState(null);
  const [activeThreadType,  setActiveThreadType]  = useState("direct");
  const [groups,            setGroups]            = useState([]);
  const [followedChannels,  setFollowedChannels]  = useState([]);
  const [discoverChannels,  setDiscoverChannels]  = useState([]);
  const [showGroupModal,    setShowGroupModal]    = useState(false);
  const [showChannelModal,  setShowChannelModal]  = useState(false);
  const [search,            setSearch]            = useState("");
  const [contactPhone,      setContactPhone]      = useState("");
  const [contactFeedback,   setContactFeedback]   = useState("");
  const [updatingProfile,   setUpdatingProfile]   = useState(false);
  const [showProfilePanel,  setShowProfilePanel]  = useState(false);
  const [profileNameInput,  setProfileNameInput]  = useState("");
  const [phoneInput,        setPhoneInput]        = useState("");
  const [phoneSaving,       setPhoneSaving]       = useState(false);
  const [phoneError,        setPhoneError]        = useState("");
  const [statusText,        setStatusText]        = useState("");
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(380);
  const isResizingRef = useRef(false);
  const [showGroupDetails,  setShowGroupDetails]  = useState(false);
  const [openCallLogsTick,  setOpenCallLogsTick]  = useState(0);

  // ── Persist theme ────────────────────────────────────────────────────────
  useEffect(() => { localStorage.setItem("appTheme", appTheme); }, [appTheme]);

  // ── Auth state ───────────────────────────────────────────────────────────
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(async (user) => {
      setAuthUser(user);
      setAuthReady(true);
      setAuthError("");
      if (!user) {
        setVaultLocked(false);
        setIdentitySetupRequired(false);
        setVaultPassword("");
        setProfile(null);
        setSelectedUser(null);
        setSelectedGroup(null);
        setSelectedChannel(null);
        return;
      }
      if (!isIdentityVaultUnlocked(user.uid)) {
        setVaultLocked(true);
        setIdentitySetupRequired(false);
        setVaultPassword("");
        return;
      }
      setVaultLocked(false);
      if (user.identitySetupRequired || !(await hasStoredIdentity(user.uid))) {
        setIdentitySetupRequired(true);
        return;
      }
      setIdentitySetupRequired(false);
      try {
        // Migrates identities for sessions restored after an application update.
        // Login already performs this call; the service de-duplicates it.
        await ensureEncryptionIdentity(user);
      } catch {
        setAuthError("Unable to restore encryption identity. Check network and try again.");
      }
    });
    return unsubscribe;
  }, []);

  // Keep the active browser's public bundles registered after backend restarts
  // or database resets. This also completes migration for already-open tabs.
  useEffect(() => {
    if (!authUser?.uid || !authUser?.idToken || authUser.vaultLocked || authUser.identitySetupRequired
      || vaultLocked || identitySetupRequired) return undefined;
    let active = true;
    let lastForcedRegistration = Date.now();
    const register = (force = false) => ensureEncryptionIdentity(authUser, { force }).catch((error) => {
      if (!active) return;
      if (/expired|sign in|authenticated/i.test(error?.message || "")) {
        const message = "Your session expired. Sign out and sign in again to restore encrypted messaging.";
        setAuthError(message);
        setStatusText(message);
      }
    });
    // Login/session restoration has already registered this identity. Reuse the
    // cached result at startup and only perform a network refresh periodically.
    register(false);
    const refreshRegistration = () => {
      lastForcedRegistration = Date.now();
      register(true);
    };
    const timer = window.setInterval(refreshRegistration, 5 * 60_000);
    const onVisible = () => {
      if (!document.hidden && Date.now() - lastForcedRegistration >= 5 * 60_000) {
        refreshRegistration();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authUser, vaultLocked, identitySetupRequired]);

  // ── Presence ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid) return undefined;
    const uid = authUser.uid;

    let heartbeatTimer = null;
    let profileTimer = null;
    let profileInFlight = false;

    const updatePresenceState = async (isOnline) => {
      try {
        await setPresence(uid, isOnline);
      } catch {}
    };

    const loadProfile = async () => {
      if (profileInFlight) return;
      profileInFlight = true;
      try {
        const { profile: current } = await fetchUserProfile(uid);
        setProfile(current || null);
      } catch {}
      finally { profileInFlight = false; }
    };

    const markOffline = () => updatePresenceState(false);
    const handleVisibility = () => updatePresenceState(!document.hidden);

    updatePresenceState(true);
    loadProfile();
    heartbeatTimer = window.setInterval(() => updatePresenceState(!document.hidden), 15_000);
    profileTimer = window.setInterval(() => {
      if (isPageHidden()) return;
      loadProfile();
    }, 20_000);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("beforeunload", markOffline);

    return () => {
      window.clearInterval(heartbeatTimer);
      window.clearInterval(profileTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", markOffline);
      markOffline();
    };
  }, [authUser?.uid]);

  useEffect(() => { setPhoneInput(profile?.phoneNumber || ""); }, [profile?.phoneNumber]);

  // ── Users ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid) return undefined;

    let active = true;
    let inFlight = false;
    const load = async () => {
      if (!active || inFlight || isPageHidden()) return;
      inFlight = true;
      try {
        const { users } = await fetchUsers();
        if (active) setAllUsers(users || []);
      } catch {
        if (active) setAllUsers([]);
      } finally { inFlight = false; }
    };

    load();
    const timer = setInterval(load, 8_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [authUser?.uid]);

  // ── Conversations ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid) return undefined;
    const uid = authUser.uid;

    let active = true;
    let inFlight = false;
    const load = async () => {
      if (!active || inFlight || isPageHidden()) return;
      inFlight = true;
      try {
        const { conversations: next } = await fetchConversations(uid);
        if (active) {
          const base = next || {};
          setConversations(base);
          const hydrated = await hydrateConversationPreviews(base, uid);
          if (active) setConversations(hydrated);
        }
      } catch {
        if (active) setConversations({});
      } finally { inFlight = false; }
    };

    load();
    const timer = setInterval(load, 3_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [authUser?.uid]);

  useEffect(() => {
    if (!authUser?.uid) return;
    const pendingDeliveries = Object.entries(conversations).filter(([, conv]) =>
      conv?.lastMessageSender &&
      conv.lastMessageSender !== authUser.uid &&
      conv.lastMessageStatus === "sent"
    );
    pendingDeliveries.forEach(([conversationId]) => {
      markDelivered(conversationId).catch(() => {});
    });
  }, [conversations, authUser?.uid]);

  // ── Groups ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid) return undefined;
    const uid = authUser.uid;

    let active = true;
    let inFlight = false;
    const load = async () => {
      if (!active || inFlight || isPageHidden()) return;
      inFlight = true;
      try {
        const { groups: next } = await fetchGroups(uid);
        if (active) setGroups(next || []);
      } catch {
        if (active) setGroups([]);
      } finally { inFlight = false; }
    };

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [authUser?.uid]);

  // ── Channels ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!authUser?.uid) return undefined;
    const uid = authUser.uid;

    let active = true;
    let inFlight = false;
    const load = async () => {
      if (!active || inFlight || isPageHidden()) return;
      inFlight = true;
      try {
        const { channels = [] } = await fetchChannels();
        if (!active) return;
        setFollowedChannels(channels.filter((c) => (c.followerIds || []).includes(uid)));
        setDiscoverChannels(channels.filter((c) => !(c.followerIds || []).includes(uid)));
      } catch {
        if (!active) return;
        setFollowedChannels([]);
        setDiscoverChannels([]);
      } finally { inFlight = false; }
    };

    load();
    const timer = setInterval(load, 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [authUser?.uid]);

  useEffect(() => { setProfileNameInput(profile?.displayName || ""); }, [profile?.displayName]);
  useEffect(() => { if (statusText) showToast(statusText); }, [statusText]);

  useEffect(() => {
    const onMove = (event) => {
      if (!isResizingRef.current) return;
      const min = 300;
      const max = Math.min(620, window.innerWidth - 360);
      const next = Math.min(max, Math.max(min, event.clientX));
      setSidebarWidth(next);
    };
    const onUp = () => {
      isResizingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);
  useEffect(() => { setShowGroupDetails(false); }, [selectedGroup?.id, activeThreadType]);
  useEffect(() => {
    if (!selectedGroup?.id) return;
    const refreshedGroup = groups.find((entry) => entry.id === selectedGroup.id);
    if (!refreshedGroup) {
      setShowGroupDetails(false);
      setSelectedGroup(null);
      return;
    }
    if (refreshedGroup !== selectedGroup) setSelectedGroup(refreshedGroup);
  }, [groups, selectedGroup]);

  // ── Contacts ──────────────────────────────────────────────────────────────
  const contacts = useMemo(() => {
    return [...allUsers].sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));
  }, [allUsers]);

  // ── Auth actions ──────────────────────────────────────────────────────────
  const submitAuth = async (event) => {
    event.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    try {
      if (authMode === "register") {
        await createUserWithEmailAndPassword(authForm.email, authForm.password, authForm.displayName.trim(), authForm.phoneNumber);
      } else {
        await signInWithEmailAndPassword(authForm.email, authForm.password);
      }
      setAuthForm({ displayName: "", phoneNumber: "", email: "", password: "" });
      setPublicView("login");
    } catch (error) {
      setAuthError(getAuthErrorMessage(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const addContactByPhone = async (event) => {
    event.preventDefault();
    if (!authUser || !contactPhone.trim()) return;
    try {
      const { candidate } = await addContactByPhoneApi({ uid: authUser.uid, phoneNumber: contactPhone });
      setContactFeedback(`✓ Secured link to ${candidate.displayName}`);
      setAllUsers((previous) => previous.some((user) => user.uid === candidate.uid) ? previous : [...previous, candidate]);
      setSelectedUser(candidate);
      setActiveThreadType("direct");
    } catch (error) {
      setContactFeedback(error?.message || "Unable to add contact right now.");
      return;
    }
    setContactPhone("");
    setTimeout(() => setContactFeedback(""), 3000);
  };

  // ── Community ─────────────────────────────────────────────────────────────
  const handleCreateGroup = async ({ name, description, memberIds }) => {
    if (!authUser) return;
    await createGroup({ name, description, memberIds, creatorId: authUser.uid });
    setShowGroupModal(false);
    setStatusText("✓ Group created.");
  };

  const handleCreateChannel = async ({ name, description }) => {
    if (!authUser) return;
    await createChannel({ name, description, creatorId: authUser.uid });
    setShowChannelModal(false);
    setStatusText("✓ Channel created.");
  };

  const toggleFollowChannel = async (channel) => {
    if (!authUser || !channel) return;
    const isFollowing = (channel.followerIds || []).includes(authUser.uid);
    if (isFollowing) {
      await unfollowChannel(channel.id, authUser.uid);
      if (selectedChannel?.id === channel.id) setSelectedChannel(null);
      setStatusText(`✓ Unfollowed ${channel.name}`);
    } else {
      await followChannel(channel.id, authUser.uid);
      setStatusText(`✓ Following ${channel.name}`);
    }
  };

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

  const leaveSelectedGroup = async () => {
    if (!authUser || activeThreadType !== "group" || !selectedGroup) return;
    const confirmed = window.confirm(`Leave ${selectedGroup.name}?`);
    if (!confirmed) return;

    try {
      await leaveGroupApi({ groupId: selectedGroup.id, userId: authUser.uid });
      setShowGroupDetails(false);
      setSelectedGroup(null);
      setStatusText("✓ You left the group.");
    } catch (error) {
      setStatusText(error?.message || "Could not leave group.");
    }
  };

  const addGroupMember = async (memberUid) => {
    if (!selectedGroup?.id || !memberUid || !authUser?.uid) return;
    try {
      await addGroupMemberApi({
        groupId: selectedGroup.id,
        requesterId: authUser.uid,
        memberUid,
      });
      setStatusText("✓ Member added to group.");
    } catch (e) {
      setStatusText(e?.message || "Could not add member.");
    }
  };

  const toggleGroupAdmin = async (memberUid, makeAdmin) => {
    if (!selectedGroup?.id || !memberUid || !authUser?.uid) return;
    try {
      await toggleGroupAdminApi({
        groupId: selectedGroup.id,
        requesterId: authUser.uid,
        memberUid,
        makeAdmin,
      });
      setStatusText(makeAdmin ? "✓ Admin granted." : "✓ Admin removed.");
    } catch (e) {
      setStatusText(e?.message || "Could not update admin role.");
    }
  };

  const removeGroupMember = async (memberUid) => {
    if (!selectedGroup?.id || !memberUid || !authUser?.uid) return;
    try {
      await removeGroupMemberApi({
        groupId: selectedGroup.id,
        requesterId: authUser.uid,
        memberUid,
      });
      setStatusText("✓ Member removed.");
    } catch (e) {
      setStatusText(e?.message || "Could not remove member.");
    }
  };

  const updateSelectedGroupPhoto = async (file) => {
    if (!authUser?.uid || !selectedGroup?.id || !file) return;
    const isAdmin = (selectedGroup.admins || []).includes(authUser.uid);
    if (!isAdmin) {
      setStatusText("Only group admins can update group display picture.");
      return;
    }
    setUpdatingProfile(true);
    try {
      const { url: photoURL } = await uploadMedia({ uid: selectedGroup.id, folder: "group", file });
      await updateGroupProfileApi({
        groupId: selectedGroup.id,
        requesterId: authUser.uid,
        photoURL,
      });
      setStatusText("✓ Group display picture updated.");
    } catch (e) {
      setStatusText(e?.message || "Failed to update group display picture.");
    } finally {
      setUpdatingProfile(false);
    }
  };

  // ── Profile ───────────────────────────────────────────────────────────────
  const updateProfileName = async (event) => {
    event.preventDefault();
    if (!authUser || !profileNameInput.trim()) return;
    setUpdatingProfile(true);
    try {
      const displayName = profileNameInput.trim();
      await updateProfile(authUser, { displayName });
      await updateUserProfile(authUser.uid, { displayName });
      setProfile((prev) => ({ ...(prev || {}), displayName }));
      setStatusText("✓ Identity updated.");
    } catch {
      setStatusText("✗ Update failed.");
    } finally {
      setUpdatingProfile(false);
    }
  };

  const savePhoneNumber = async (event) => {
    event.preventDefault();
    if (!phoneInput.trim()) return;
    setPhoneSaving(true);
    setPhoneError("");
    try {
      const { profile: updated } = await updateMyPhoneNumber(phoneInput.trim());
      setProfile(updated);
      setStatusText("✓ Phone number saved. Other users can now find you by it.");
    } catch (error) {
      setPhoneError(error.message || "Unable to save phone number.");
    } finally {
      setPhoneSaving(false);
    }
  };

  const updateProfilePicture = async (file) => {
    if (!authUser || !file) return;
    setUpdatingProfile(true);
    try {
      const { url: photoURL } = await uploadMedia({ uid: authUser.uid, folder: "avatars", file });
      await updateProfile(authUser, { photoURL });
      await updateUserProfile(authUser.uid, { photoURL });
      setProfile((prev) => ({ ...(prev || {}), photoURL }));
      setAllUsers((prev) => prev.map((u) => (u.uid === authUser.uid ? { ...u, photoURL } : u)));
      setStatusText("✓ Profile picture updated.");
    } catch {
      setStatusText("✗ Upload failed.");
    } finally {
      setUpdatingProfile(false);
    }
  };

  const updateBrandLogo = async (file) => {
    if (!authUser || !file) return;
    setUpdatingProfile(true);
    try {
      const { url: logoURL } = await uploadMedia({ uid: authUser.uid, folder: "logos", file });
      await updateUserProfile(authUser.uid, { logoURL });
      setStatusText("✓ Logo updated.");
    } catch {
      setStatusText("✗ Logo upload failed.");
    } finally {
      setUpdatingProfile(false);
    }
  };

  const logout = async () => {
    try {
      if (authUser) {
        await setPresence(authUser.uid, false);
      }
    } catch (e) {
      console.warn("Failed to update online status during logout:", e);
    } finally {
      await signOut();
    }
  };

  const unlockVault = async (event) => {
    event.preventDefault();
    if (!authUser?.uid || !vaultPassword) return;
    setVaultUnlocking(true);
    setVaultUnlockError("");
    try {
      await unlockIdentityVault(authUser.uid, vaultPassword);
      setVaultLocked(false);
      setVaultPassword("");
      if (await hasStoredIdentity(authUser.uid)) {
        await finishIdentitySetup(authUser);
        setIdentitySetupRequired(false);
      } else {
        setIdentitySetupRequired(true);
      }
    } catch (error) {
      lockIdentityVault(authUser.uid);
      setVaultUnlockError(error?.message || "Unable to unlock the local identity vault.");
      setVaultPassword("");
    } finally {
      setVaultUnlocking(false);
    }
  };

  const createDeviceIdentity = async () => {
    if (!window.confirm('No private identity was found in this browser. Messages from a previous device may remain unreadable unless you restore its encrypted backup. Create a new device identity?')) return;
    setVaultUnlocking(true);
    setVaultUnlockError("");
    try {
      await finishIdentitySetup(authUser);
      setIdentitySetupRequired(false);
    } catch (error) {
      setVaultUnlockError(error?.message || "Unable to create this device identity.");
    } finally {
      setVaultUnlocking(false);
    }
  };

  const downloadVaultBackup = async () => {
    try {
      const backup = await exportIdentityVaultBackup(authUser.uid);
      const blob = new Blob([backup], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `quantx-${authUser.uid}-encrypted-vault.json`;
      link.click();
      URL.revokeObjectURL(url);
      setStatusText("Encrypted identity backup downloaded.");
    } catch (error) {
      setStatusText(error?.message || "Unable to export the encrypted identity backup.");
    }
  };

  const restoreVaultBackup = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !authUser?.uid) return;
    const backupPassword = window.prompt("Enter the password used when this encrypted identity backup was created:");
    if (backupPassword === null) return;
    try {
      const backup = await file.text();
      await importIdentityVaultBackup(authUser.uid, backup, backupPassword);
      if (identitySetupRequired) {
        await finishIdentitySetup(authUser);
        setIdentitySetupRequired(false);
      } else {
        setStatusText("Encrypted identity backup merged with the current vault.");
      }
    } catch (error) {
      setStatusText(error?.message || "Unable to restore the encrypted identity backup.");
    }
  };

  // ── Boot loader ───────────────────────────────────────────────────────────
  if (!authReady) {
    return (
      <div className={`qx-boot app-theme-${appTheme}`}>
        <div className="qx-boot-card">
          <div className="qx-boot-brand">
            <div className="qx-boot-logo">
              <span>Q</span>
              <div className="qx-boot-ring" />
              <div className="qx-boot-ring qx-boot-ring-2" />
            </div>
            <h1>QUANTX</h1>
          </div>
          <div className="qx-boot-status">
            <div className="qx-boot-bar"><div className="qx-boot-bar-fill" /></div>
            <p>Initializing secure workspace…</p>
          </div>
          <button type="button" className="qx-theme-toggle" onClick={() => setAppTheme((p) => p === "dark" ? "light" : "dark")}>
            {appTheme === "dark" ? "☀ Light" : "☾ Dark"}
          </button>
        </div>
      </div>
    );
  }

  if (authUser && vaultLocked) {
    return (
      <div className={`qx-boot app-theme-${appTheme}`}>
        <form className="qx-boot-card" onSubmit={unlockVault}>
          <div className="qx-boot-brand"><h1>QUANTX</h1></div>
          <div className="qx-vault-lock-copy">
            <h2>Unlock your private identity vault</h2>
            <p>Your private keys are encrypted in this browser. Enter your account password or the password used for your imported backup.</p>
          </div>
          <label className="qx-vault-password-label" htmlFor="vault-password">Vault password</label>
          <input
            id="vault-password"
            className="qx-vault-password"
            type="password"
            autoComplete="current-password"
            value={vaultPassword}
            onChange={(event) => setVaultPassword(event.target.value)}
            required
          />
          {vaultUnlockError && <p className="qx-vault-error" role="alert">{vaultUnlockError}</p>}
          <button type="submit" className="qx-btn qx-btn--primary" disabled={vaultUnlocking}>
            {vaultUnlocking ? "Unlocking vault…" : "Unlock and continue"}
          </button>
          <button type="button" className="qx-vault-signout" onClick={logout}>Sign out</button>
        </form>
      </div>
    );
  }

  if (authUser && identitySetupRequired) {
    return (
      <div className={`qx-boot app-theme-${appTheme}`}>
        <section className="qx-boot-card qx-identity-setup-card">
          <div className="qx-boot-brand"><h1>QUANTX</h1></div>
          <div className="qx-vault-lock-copy">
            <h2>Restore this device identity</h2>
            <p>No private identity is stored in this browser. Import an encrypted backup to preserve the identity used for earlier messages, or explicitly create a new device identity.</p>
          </div>
          {vaultUnlockError && <p className="qx-vault-error" role="alert">{vaultUnlockError}</p>}
          <label className="qx-vault-import-label" htmlFor="vault-backup-import">Choose encrypted identity backup</label>
          <input id="vault-backup-import" type="file" accept="application/json,.json" hidden onChange={restoreVaultBackup} />
          <button type="button" className="qx-btn qx-btn--primary" disabled={vaultUnlocking} onClick={createDeviceIdentity}>
            {vaultUnlocking ? "Creating identity…" : "Create a new device identity"}
          </button>
          <button type="button" className="qx-vault-signout" onClick={logout}>Sign out</button>
        </section>
      </div>
    );
  }

  // ── Public / Auth pages ───────────────────────────────────────────────────
  if (!authUser) {
    if (publicView === "home") {
      return (
        <PublicHomePage
          appTheme={appTheme}
          onToggleTheme={() => setAppTheme((p) => p === "dark" ? "light" : "dark")}
          onNavigate={(view) => { setAuthMode(view === "register" ? "register" : "login"); setPublicView(view); }}
        />
      );
    }
    return (
      <AuthPage
        appTheme={appTheme}
        authMode={authMode}
        authForm={authForm}
        authLoading={authLoading}
        authError={authError}
        onToggleTheme={() => setAppTheme((p) => p === "dark" ? "light" : "dark")}
        onModeChange={setAuthMode}
        onFormChange={(field, value) => setAuthForm((prev) => ({ ...prev, [field]: value }))}
        onSubmit={submitAuth}
        onBackToHome={() => setPublicView("home")}
      />
    );
  }

  // ── Main shell ────────────────────────────────────────────────────────────
  return (
    <div className={`qx-shell app-theme-${appTheme} ${showMobileSidebar ? "sidebar-open" : ""}`} style={{ gridTemplateColumns: `64px ${sidebarWidth}px 8px 1fr` }}>
      <aside className="qx-nav-rail" aria-label="Primary navigation">
        <div className="qx-nav-rail-top">
          <button type="button" className="qx-rail-btn qx-rail-btn--active" title="Chats">💬</button>
          <button type="button" className="qx-rail-btn" title="Status" onClick={() => setStatusText("Status is coming soon.")}>◉</button>
          <button
            type="button"
            className="qx-rail-btn"
            title="Calls"
            onClick={() => {
              setOpenCallLogsTick((prev) => prev + 1);
              setStatusText("Opened call logs.");
            }}
          >
            📞
          </button>
          <button type="button" className="qx-rail-btn" title="New Group" onClick={() => setShowGroupModal(true)}>👥</button>
        </div>
        <div className="qx-nav-rail-bottom">
          <button
            type="button"
            className="qx-rail-theme-toggle"
            title={`Switch to ${appTheme === "dark" ? "light" : "dark"} mode`}
            aria-label={`Switch to ${appTheme === "dark" ? "light" : "dark"} mode`}
            onClick={() => setAppTheme((p) => p === "dark" ? "light" : "dark")}
          >
            {appTheme === "dark" ? "☀" : "🌙"}
          </button>
        </div>
      </aside>

      <Sidebar
        authUser={authUser}
        profile={profile}
        contacts={contacts}
        groups={groups}
        followedChannels={followedChannels}
        discoverChannels={discoverChannels}
        conversations={conversations}
        activeThreadType={activeThreadType}
        selectedUser={selectedUser}
        selectedGroup={selectedGroup}
        selectedChannel={selectedChannel}
        onSelectUser={(user) => {
          setActiveThreadType("direct");
          setSelectedUser(user);
          setSelectedGroup(null);
          setSelectedChannel(null);
          setShowMobileSidebar(false);
        }}
        onSelectGroup={(group) => {
          setActiveThreadType("group");
          setSelectedGroup(group);
          setSelectedUser(null);
          setSelectedChannel(null);
          setShowGroupDetails(false);
        }}
        onSelectChannel={(channel) => {
          setActiveThreadType("channel");
          setSelectedChannel(channel);
          setSelectedUser(null);
          setSelectedGroup(null);
        }}
        search={search}
        onSearch={setSearch}
        onAddContact={addContactByPhone}
        contactPhone={contactPhone}
        onContactPhoneChange={setContactPhone}
        contactFeedback={contactFeedback}
        statusText={statusText}
        appTheme={appTheme}
        onToggleTheme={() => setAppTheme((p) => p === "dark" ? "light" : "dark")}
        onShowSettings={() => setShowProfilePanel((p) => !p)}
        onCreateGroup={() => setShowGroupModal(true)}
        onCreateChannel={() => setShowChannelModal(true)}
        onToggleFollowChannel={toggleFollowChannel}
        onLogout={logout}
        showMobileSidebar={showMobileSidebar}
      />

      <div
        className="qx-shell-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onMouseDown={() => {
          isResizingRef.current = true;
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }}
      />

      {/* Profile panel */}
      {showProfilePanel && (
        <div className="qx-profile-panel-overlay" onClick={() => setShowProfilePanel(false)}>
          <div className="qx-profile-panel" onClick={(e) => e.stopPropagation()}>
            <div className="qx-profile-header">
              <div className="qx-profile-avatar-wrap">
                <img
                  className="qx-profile-avatar"
                  src={profile?.photoURL || "/avatar-default.svg"}
                  alt={profile?.displayName}
                />
                <label htmlFor="profile-photo" className="qx-avatar-edit" title="Change photo">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                </label>
                <input id="profile-photo" type="file" hidden accept="image/*" onChange={(e) => e.target.files?.[0] && updateProfilePicture(e.target.files[0])} />
              </div>
              <div>
                <p className="qx-profile-name">{profile?.displayName || "Agent"}</p>
                <p className="qx-profile-phone">{profile?.phoneNumber || "No phone number saved"}</p>
                <p className="qx-profile-phone">{authUser.email}</p>
                <div className="qx-status-dot-row"><span className="qx-status-dot" /><span>Online & Secure</span></div>
              </div>
              <button type="button" className="qx-profile-close" onClick={() => setShowProfilePanel(false)}>✕</button>
            </div>
            <form className="qx-profile-form" onSubmit={updateProfileName}>
              <div className="qx-form-group">
                <label>Display Name</label>
                <input
                  type="text"
                  value={profileNameInput}
                  placeholder="Enter your name"
                  onChange={(e) => setProfileNameInput(e.target.value)}
                  minLength={2}
                  required
                />
              </div>
              <button type="submit" className="qx-btn qx-btn--primary" disabled={updatingProfile}>
                {updatingProfile ? <><span className="qx-spinner-sm" /> Updating…</> : "Save Identity"}
              </button>
            </form>
            <form className="qx-profile-form" onSubmit={savePhoneNumber}>
              <div className="qx-form-group">
                <label htmlFor="account-phone">Your phone number</label>
                <input
                  id="account-phone"
                  type="tel"
                  value={phoneInput}
                  placeholder="03288179010 or +923288179010"
                  onChange={(event) => setPhoneInput(event.target.value)}
                  autoComplete="tel"
                  required
                />
                <small className="qx-profile-phone-hint">Save the number that belongs to this account so others can add you.</small>
              </div>
              {phoneError && <p className="qx-profile-phone-error" role="alert">{phoneError}</p>}
              <button type="submit" className="qx-btn qx-btn--primary" disabled={phoneSaving}>
                {phoneSaving ? "Saving…" : "Save Phone Number"}
              </button>
            </form>
            <div className="qx-profile-uploads">
              <label htmlFor="brand-logo" className="qx-upload-btn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                Upload Logo
              </label>
              <input id="brand-logo" type="file" hidden accept="image/*" onChange={(e) => e.target.files?.[0] && updateBrandLogo(e.target.files[0])} />
            </div>
            <ProfileKeyInspector userId={authUser.uid} />
            <section className="qx-vault-controls" aria-label="Private identity vault">
              <h3>Private identity vault</h3>
              <p>Keys are encrypted at rest and locked when you sign out or reload QuantX.</p>
              <button type="button" className="qx-btn qx-btn--primary" onClick={downloadVaultBackup}>Download encrypted backup</button>
              <label className="qx-vault-import-label" htmlFor="vault-backup-import">Import encrypted backup</label>
              <input id="vault-backup-import" type="file" accept="application/json,.json" hidden onChange={restoreVaultBackup} />
              <button type="button" className="qx-vault-signout" onClick={() => { lockIdentityVault(authUser.uid); setVaultLocked(true); setVaultPassword(""); setVaultUnlockError(""); setShowProfilePanel(false); }}>Lock vault</button>
            </section>
            <button type="button" className="qx-logout-btn" onClick={logout}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
              Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Chat window or welcome screen */}
      {!selectedUser && !selectedGroup && !selectedChannel ? (
        <div className="qx-welcome">
          {profile && !profile.phoneNumber && (
            <button type="button" className="qx-phone-prompt" onClick={() => setShowProfilePanel(true)}>
              Add your phone number in your profile so contacts can find you →
            </button>
          )}
          <div className="qx-welcome-card">
            <div className="qx-welcome-graphic">
              <div className="qx-welcome-orb">
                <span>📱</span>
              </div>
            </div>
            <h3>Download App for Desktop</h3>
            <p>Get extra features like voice and video calling, screen sharing and more.</p>
            <button type="button" className="qx-btn qx-btn--primary">Download</button>
          </div>
          <div className="qx-welcome-shortcuts">
            <div className="qx-shortcut-tile"><span>📄</span><small>Send document</small></div>
            <div className="qx-shortcut-tile"><span>👤</span><small>Add contact</small></div>
            <div className="qx-shortcut-tile"><span>✳</span><small>Ask AI</small></div>
          </div>
        </div>
      ) : showGroupDetails && activeThreadType === "group" && selectedGroup ? (
        <GroupDetailsPage
          selectedGroup={selectedGroup}
          authUser={authUser}
          usersById={usersById}
          contacts={contacts}
          updatingProfile={updatingProfile}
          onUpdateGroupPhoto={updateSelectedGroupPhoto}
          onBack={() => setShowGroupDetails(false)}
          onLeaveGroup={leaveSelectedGroup}
          onToggleAdmin={toggleGroupAdmin}
          onRemoveMember={removeGroupMember}
          onAddMember={addGroupMember}
        />
      ) : (
        <ChatWindow
          authUser={authUser}
          profile={profile}
          activeThreadType={activeThreadType}
          selectedUser={selectedUser}
          selectedGroup={selectedGroup}
          selectedChannel={selectedChannel}
          conversations={conversations}
          allUsers={allUsers}
          contacts={contacts}
          onOpenGroupDetails={() => setShowGroupDetails(true)}
          onLeaveGroup={leaveSelectedGroup}
          onOpenMobileSidebar={() => setShowMobileSidebar(true)}
          // FIX: was missing — channel follow toggle inside ChatWindow header now works
          onUpdateConversation={({ type, channel }) => {
            if (type === "toggleFollow") toggleFollowChannel(channel);
          }}
          openCallLogsTick={openCallLogsTick}
        />
      )}

      <CreateGroupModal
        open={showGroupModal}
        contacts={contacts}
        onClose={() => setShowGroupModal(false)}
        onCreate={handleCreateGroup}
      />
      <CreateChannelModal
        open={showChannelModal}
        onClose={() => setShowChannelModal(false)}
        onCreate={handleCreateChannel}
      />

      {showMobileSidebar && (
        <div className="qx-overlay" onClick={() => setShowMobileSidebar(false)} />
      )}
    </div>
  );
}

export default App;
