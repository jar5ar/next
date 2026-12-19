/* NEXT live module — every button real.
   Loads after next-supabase.js. Uses the same Supabase client (window.NEXT).
   - Face-to-face 1-1 + group video/voice: WebRTC mesh, signaling over
     Supabase Realtime broadcast + presence. Media is peer-to-peer, $0.
     Free STUN only (no TURN): most home/mobile networks connect; strict
     symmetric NATs may fail — that needs a paid TURN relay, said honestly
     in the call UI when a connection fails.
   - Homepage video generator: tries the free ShortsForge HF ZeroGPU Space
     (Wan2.2 image-to-video) when it is deployed; until then / on quota,
     generates a real motion video in the browser (canvas + MediaRecorder)
     so the button always produces a downloadable, postable video.
   - Messages/group chats, communities, marketplace, events, notifications,
     business/ads, stories, watch/live, search, composer photo/video:
     real Supabase tables from supabase/004_next_reconcile.sql. */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  var escH = function (s) { return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;"); };
  var db = null, me = null, myName = "NEXT member";
  var people = {};        // id -> profile row
  var convos = [], activeConvoId = null, convoMembers = {};
  var groups = [], listings = [], events = [], notifs = [], bizPages = [], ads = [];
  var activeCat = "All", booted = false, tablesOk = true;

  function fail(what, e) {
    console.error("[NEXT live]", what, e);
    var m = (e && e.message) || "try again";
    if (/relation|does not exist|schema cache/i.test(m))
      m = "database update 004 not run yet — run supabase/004_next_reconcile.sql";
    toast(what + " failed: " + m);
  }
  function initials(n) { return String(n || "N").trim().split(/\s+/).slice(0, 2)
    .map(function (w) { return w[0] || ""; }).join("").toUpperCase() || "N"; }
  function person(id) {
    if (id === me.id) return { name: myName, initials: initials(myName), color: "c1" };
    var p = people[id];
    return p ? { name: p.display_name, initials: initials(p.display_name),
                 color: /^c[1-8]$/.test(p.color||"") ? p.color : "c2" }
             : { name: "NEXT member", initials: "N", color: "c2" };
  }
  function remember(rows) { (rows || []).forEach(function (p) {
    if (p && p.id) { people[p.id] = p;
      if (typeof PEOPLE !== "undefined") PEOPLE[p.id] = {
        name: p.display_name, initials: initials(p.display_name),
        color: /^c[1-8]$/.test(p.color||"") ? p.color : "c2", sub: p.username ? "@" + p.username : "NEXT member" }; }
  }); }
  function timeOf(iso) { var d = new Date(iso), h = d.getHours();
    return (h % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") +
           " " + (h >= 12 ? "PM" : "AM"); }
  function ago(iso) { var m = Math.max(0, (Date.now() - new Date(iso)) / 60000);
    return m < 60 ? Math.round(m) + "m" : m < 1440 ? Math.round(m / 60) + "h"
                  : Math.round(m / 1440) + "d"; }

  /* ---------------------------------------------------------- styles + modal */
  var css = document.createElement("style");
  css.textContent =
    ".nx-modal{position:fixed;inset:0;z-index:120;background:rgba(8,12,24,.66);" +
    "display:none;align-items:center;justify-content:center;padding:16px}" +
    ".nx-modal.open{display:flex}.nx-box{background:var(--card,#fff);color:var(--ink,#111);" +
    "border-radius:18px;max-width:460px;width:100%;max-height:88vh;overflow:auto;padding:20px}" +
    ".nx-box h3{margin:0 0 12px}.nx-box label{display:block;font-weight:600;margin:10px 0 4px}" +
    ".nx-box input,.nx-box textarea,.nx-box select{width:100%;padding:10px;border:1px solid var(--line,#ccd);" +
    "border-radius:10px;box-sizing:border-box;background:var(--card2,#f4f6fa);color:inherit}" +
    ".nx-row{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}" +
    ".nx-pick{display:flex;align-items:center;gap:10px;padding:8px 2px}" +
    ".nx-call{position:fixed;inset:0;z-index:130;background:#0a0f1e;color:#fff;display:none;" +
    "flex-direction:column}.nx-call.open{display:flex}" +
    ".nx-grid{flex:1;display:grid;gap:8px;padding:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));" +
    "align-content:center;overflow:auto}" +
    ".nx-tile{position:relative;background:#16203a;border-radius:14px;overflow:hidden;min-height:160px}" +
    ".nx-tile video{width:100%;height:100%;object-fit:cover;display:block;aspect-ratio:4/3}" +
    ".nx-tile .nx-nm{position:absolute;left:8px;bottom:8px;background:rgba(0,0,0,.55);" +
    "padding:2px 9px;border-radius:99px;font-size:12.5px;font-weight:600}" +
    ".nx-bar{display:flex;gap:10px;justify-content:center;padding:14px;flex-wrap:wrap}" +
    ".nx-bar button{border:0;border-radius:99px;padding:12px 18px;font-weight:700;cursor:pointer}" +
    ".nx-hang{background:#e0243c;color:#fff}.nx-ctl{background:#26335a;color:#fff}" +
    ".nx-ctl.off{background:#e8ecf6;color:#16203a}" +
    "#nxGen video{width:100%;border-radius:12px;margin-top:10px;background:#000}" +
    ".nx-note{font-size:12.5px;color:var(--ink2,#54617a);margin-top:8px}";
  document.head.appendChild(css);

  var modal = document.createElement("div");
  modal.className = "nx-modal"; modal.id = "nxModal";
  modal.innerHTML = '<div class="nx-box" role="dialog"></div>';
  document.body.appendChild(modal);
  modal.addEventListener("click", function (e) {
    if (e.target === modal) closeModal(); });
  function openModal(html) { modal.firstElementChild.innerHTML = html;
    modal.classList.add("open"); }
  function closeModal() { modal.classList.remove("open"); }
  function modalForm(title, fields, submitLabel, onSubmit) {
    openModal("<h3>" + escH(title) + "</h3><form id='nxForm'>" + fields +
      "<div class='nx-row'><button class='btn btn-brand' type='submit'>" +
      escH(submitLabel) + "</button>" +
      "<button class='btn btn-ghost' type='button' id='nxCancel'>Cancel</button></div></form>");
    $("#nxCancel").onclick = closeModal;
    $("#nxForm").onsubmit = function (e) { e.preventDefault();
      if (e.target.dataset.pending) return; e.target.dataset.pending = "1";
      var sb = e.target.querySelector("[type=submit]");
      if (sb) sb.disabled = true;
      onSubmit(new FormData(e.target), e.target); };
  }
  function field(name, label, attrs) {
    return "<label>" + escH(label) + "</label><input name='" + name + "' " +
           (attrs || "") + ">";
  }

  /* ---------------------------------------------------------- upload helper */
  function upload(file, folder) {
    var ext = (file.name.split(".").pop() || "").toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (!ext || ext.length > 5 || ext === file.name.toLowerCase()) {
      // Android pickers can hand back names with no extension; derive it
      // from the MIME type so storage/rendering still recognise the file.
      var mime = { "image/jpeg": "jpg", "image/png": "png",
        "image/gif": "gif", "image/webp": "webp", "image/heic": "heic",
        "image/heif": "heif", "video/mp4": "mp4", "video/webm": "webm",
        "video/quicktime": "mov" };
      ext = mime[file.type] || "bin";
    }
    var path = me.id + "/" + folder + "-" + Date.now() + "." + ext;
    return db.storage.from("next-media").upload(path, file,
      { contentType: file.type || "application/octet-stream" })
      .then(function (r) { if (r.error) throw r.error;
        return db.storage.from("next-media").getPublicUrl(path).data.publicUrl; });
  }
  function pickFile(accept) {
    return new Promise(function (res) {
      var i = document.createElement("input");
      i.type = "file"; i.accept = accept;
      // Must be in the DOM: Android Chrome can silently ignore click()
      // on a detached file input, so tapping Photo did nothing at all.
      // Off-screen but NOT display:none (some browsers ignore that too).
      i.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;" +
        "width:1px;height:1px";
      i.setAttribute("aria-hidden", "true");
      var done = false;
      function finish(f) {
        if (done) return; done = true;
        window.removeEventListener("focus", onFocus);
        if (i.parentNode) i.parentNode.removeChild(i);
        res(f || null);
      }
      function onFocus() {
        // Picker closed. Give onchange a beat to fire first (order varies
        // by browser), then treat no file as a cancel — never hang silent.
        setTimeout(function () {
          finish(i.files && i.files[0] ? i.files[0] : null);
        }, 700);
      }
      i.onchange = function () { finish(i.files[0] || null); };
      i.oncancel = function () { finish(null); };
      document.body.appendChild(i);
      window.addEventListener("focus", onFocus);
      i.click();
    });
  }
  function refreshFeed() {
    if (window.NEXT && typeof window.NEXT.loadFeed === "function")
      return window.NEXT.loadFeed();
    return Promise.resolve();
  }
  function copyText(t, doneMsg) {
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = t;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast(doneMsg); }
      catch (e) { toast("Copy blocked — long-press to copy: " + t); }
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(t).then(function () { toast(doneMsg); }, fallback);
    else fallback();
  }

  /* ============================================================ CALLS
     Mesh WebRTC: every participant connects to every other (good to ~6).
     Signaling: Supabase Realtime broadcast on next-call:<room> + presence.
     Invite ring: broadcast on next-ring:<userId>. Camera/mic only start
     after the user taps call/accept — never on page load. */
  var call = null; // {room,title,chan,peers:{},stream,video,audience,started}
  var ICE = { iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" } ] };

  var callEl = document.createElement("div");
  callEl.className = "nx-call"; callEl.id = "nxCall";
  callEl.innerHTML =
    "<div style='padding:14px 16px 0;display:flex;gap:10px;align-items:center'>" +
    "<b id='nxCallTitle' style='font-size:17px'>Call</b>" +
    "<span id='nxCallState' style='opacity:.75;font-size:13px'></span></div>" +
    "<div class='nx-grid' id='nxGrid'></div>" +
    "<div class='nx-bar'>" +
    "<button class='nx-ctl' id='nxMute'>Mute</button>" +
    "<button class='nx-ctl' id='nxCam'>Camera off</button>" +
    "<button class='nx-ctl' id='nxShare'>Share screen</button>" +
    "<button class='nx-ctl' id='nxInvite'>Copy invite link</button>" +
    "<button class='nx-hang' id='nxHang'>Hang up</button></div>";
  document.body.appendChild(callEl);

  function tile(id, label, stream, muted) {
    var t = document.getElementById("nx-tile-" + id);
    if (!t) {
      t = document.createElement("div"); t.className = "nx-tile";
      t.id = "nx-tile-" + id;
      t.innerHTML = "<video autoplay playsinline" + (muted ? " muted" : "") +
        "></video><span class='nx-nm'></span>";
      $("#nxGrid").appendChild(t);
    }
    t.querySelector(".nx-nm").textContent = label;
    var v = t.querySelector("video");
    if (v.srcObject !== stream) v.srcObject = stream;
    v.play().catch(function () {});
    return t;
  }
  function callState(t) { $("#nxCallState").textContent = t; }

  function startCall(opts) {
    // opts: {room, title, video, audience, invite:[userIds], liveId}
    if (call) { toast("Already in a call — hang up first."); return Promise.resolve(); }
    var wantVideo = opts.video !== false && !opts.audience;
    var media = opts.audience
      ? Promise.resolve(null)
      : navigator.mediaDevices.getUserMedia(
          { audio: true, video: wantVideo ? { facingMode: "user" } : false })
          .catch(function () { // camera denied -> voice only, say so
            if (wantVideo) { toast("Camera blocked — joining voice only.");
              return navigator.mediaDevices.getUserMedia({ audio: true }); }
            throw new Error("Microphone blocked — allow it in browser settings.");
          });
    return media.then(function (stream) {
      call = { room: opts.room, title: opts.title || "NEXT call",
               peers: {}, stream: stream, video: wantVideo,
               audience: !!opts.audience, liveId: opts.liveId || null,
               chan: null, screen: null };
      $("#nxCallTitle").textContent = call.title;
      $("#nxGrid").innerHTML = "";
      callEl.classList.add("open");
      callState(opts.audience ? "Watching live…" : "Connecting…");
      if (stream) tile("me", myName + " (you)", stream, true);
      $("#nxMute").textContent = "Mute"; $("#nxMute").classList.remove("off");
      $("#nxCam").textContent = "Camera off"; $("#nxCam").classList.remove("off");
      $("#nxMute").style.display = stream ? "" : "none";
      $("#nxCam").style.display = stream && wantVideo ? "" : "none";
      $("#nxShare").style.display = stream && navigator.mediaDevices.getDisplayMedia ? "" : "none";

      var chan = db.channel("next-call:" + opts.room,
        { config: { broadcast: { self: false },
                    presence: { key: me.id } } });
      call.chan = chan;
      chan.on("broadcast", { event: "signal" }, function (m) {
        var p = m.payload;
        if (!p || p.to !== me.id || p.from === me.id) return;
        handleSignal(p);
      });
      chan.on("presence", { event: "sync" }, function () {
        var state = chan.presenceState();
        Object.keys(state).forEach(function (uid) {
          if (uid !== me.id && call && !call.peers[uid]) connectPeer(uid, true);
        });
        Object.keys(call ? call.peers : {}).forEach(function (uid) {
          if (!state[uid]) dropPeer(uid);
        });
        if (call) callState(Object.keys(call.peers).length
          ? "In call · " + (Object.keys(call.peers).length + 1) + " people"
          : "Waiting for others to join… share the invite link");
      });
      // supabase-js subscribe() returns the channel, NOT a promise —
      // .then() on it threw and killed every call/live join instantly.
      var rung = false;
      chan.subscribe(function (status) {
        if (status === "SUBSCRIBED") {
          chan.track({ name: myName, at: Date.now() });
          if (!rung) { rung = true;
            (opts.invite || []).forEach(function (uid) { ring(uid, opts); }); }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          callState("Connection problem — hang up and try again.");
        }
      });
      return Promise.resolve();
    }).catch(function (e) { fail("Starting call", e);
      if (opts.liveId) db.from("live_sessions")
        .update({ ended_at: new Date().toISOString() }).eq("id", opts.liveId)
        .then(function () { loadWatch(); });
      endCall(true); });
  }

  function ring(uid, opts) {
    var ch = db.channel("next-ring:" + uid);
    ch.subscribe(function (s) {
      if (s !== "SUBSCRIBED") return;
      ch.send({ type: "broadcast", event: "ring", payload: {
        from: me.id, fromName: myName, room: opts.room,
        title: opts.title, video: opts.video !== false } })
        .then(function () { db.removeChannel(ch); });
    });
  }
  function listenForRings() {
    db.channel("next-ring:" + me.id)
      .on("broadcast", { event: "ring" }, function (m) {
        var p = m.payload; if (!p || call) return;
        openModal("<h3>" + (p.video ? "📹 Video call" : "📞 Voice call") + "</h3>" +
          "<p><b>" + escH(p.fromName || "Someone") + "</b> is calling you on NEXT.</p>" +
          "<div class='nx-row'><button class='btn btn-brand' id='nxAccept'>Accept</button>" +
          "<button class='btn btn-ghost' id='nxDecline'>Decline</button></div>");
        $("#nxAccept").onclick = function () { closeModal();
          startCall({ room: p.room, title: p.title || "Call with " + p.fromName,
                      video: p.video }); };
        $("#nxDecline").onclick = closeModal;
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      }).subscribe();
  }

  function connectPeer(uid, initiate) {
    if (!call || call.peers[uid]) return call && call.peers[uid];
    var pc = new RTCPeerConnection(ICE);
    var peer = { pc: pc, polite: me.id > uid, makingOffer: false,
                 ignoreOffer: false, stream: new MediaStream() };
    call.peers[uid] = peer;
    if (call.stream) call.stream.getTracks().forEach(function (t) {
      pc.addTrack(t, call.stream); });
    else { pc.addTransceiver("audio", { direction: "recvonly" });
           pc.addTransceiver("video", { direction: "recvonly" }); }
    pc.ontrack = function (e) {
      e.streams[0].getTracks().forEach(function (t) { peer.stream.addTrack(t); });
      tile(uid, person(uid).name, peer.stream, false);
    };
    pc.onicecandidate = function (e) {
      if (e.candidate) sendSignal(uid, { candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === "failed")
        callState("Connection to " + person(uid).name +
          " failed — their network may block direct calls (needs TURN relay).");
      if (["disconnected", "closed"].indexOf(pc.connectionState) >= 0)
        setTimeout(function () { if (pc.connectionState !== "connected") dropPeer(uid); }, 4000);
    };
    pc.onnegotiationneeded = function () {
      if (!initiate && !call.stream) return;
      peer.makingOffer = true;
      pc.setLocalDescription()
        .then(function () { sendSignal(uid, { description: pc.localDescription }); })
        .catch(function (e) { console.warn(e); })
        .then(function () { peer.makingOffer = false; });
    };
    return peer;
  }
  function sendSignal(to, data) {
    if (!call || !call.chan) return;
    call.chan.send({ type: "broadcast", event: "signal",
      payload: Object.assign({ from: me.id, to: to }, data) });
  }
  function handleSignal(p) {
    var peer = connectPeer(p.from, false); if (!peer) return;
    var pc = peer.pc;
    if (p.description) {
      var collision = p.description.type === "offer" &&
        (peer.makingOffer || pc.signalingState !== "stable");
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      Promise.resolve()
        .then(function () { if (collision) return pc.setLocalDescription({ type: "rollback" }); })
        .then(function () { return pc.setRemoteDescription(p.description); })
        .then(function () {
          if (p.description.type === "offer")
            return pc.setLocalDescription().then(function () {
              sendSignal(p.from, { description: pc.localDescription }); });
        }).catch(function (e) { console.warn("[NEXT call]", e); });
    } else if (p.candidate) {
      pc.addIceCandidate(p.candidate).catch(function (e) {
        if (!peer.ignoreOffer) console.warn(e); });
    }
  }
  function dropPeer(uid) {
    if (!call || !call.peers[uid]) return;
    try { call.peers[uid].pc.close(); } catch (e) {}
    delete call.peers[uid];
    var t = document.getElementById("nx-tile-" + uid); if (t) t.remove();
  }
  function endCall(silent) {
    if (!call) { callEl.classList.remove("open"); return; }
    var c = call; call = null;
    Object.keys(c.peers).forEach(function (uid) {
      try { c.peers[uid].pc.close(); } catch (e) {} });
    if (c.stream) c.stream.getTracks().forEach(function (t) { t.stop(); });
    if (c.screen) c.screen.getTracks().forEach(function (t) { t.stop(); });
    if (c.chan) db.removeChannel(c.chan);
    if (c.liveId) db.from("live_sessions")
      .update({ ended_at: new Date().toISOString() }).eq("id", c.liveId)
      .then(function () { loadWatch(); });
    callEl.classList.remove("open");
    if (!silent) toast("Call ended.");
  }
  $("#nxHang").onclick = function () { endCall(); };
  $("#nxMute").onclick = function () {
    if (!call || !call.stream) return;
    var t = call.stream.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled;
    this.textContent = t.enabled ? "Mute" : "Unmute";
    this.classList.toggle("off", !t.enabled);
  };
  $("#nxCam").onclick = function () {
    if (!call || !call.stream) return;
    var t = call.stream.getVideoTracks()[0]; if (!t) return;
    t.enabled = !t.enabled;
    this.textContent = t.enabled ? "Camera off" : "Camera on";
    this.classList.toggle("off", !t.enabled);
  };
  $("#nxInvite").onclick = function () {
    if (!call) return;
    copyText(location.origin + location.pathname + "?call=" +
      encodeURIComponent(call.room), "Invite link copied — send it to anybody on NEXT.");
  };
  $("#nxShare").onclick = function () {
    if (!call || !call.stream) return;
    navigator.mediaDevices.getDisplayMedia({ video: true }).then(function (s) {
      call.screen = s;
      var track = s.getVideoTracks()[0];
      Object.values(call.peers).forEach(function (peer) {
        var sender = peer.pc.getSenders().find(function (x) {
          return x.track && x.track.kind === "video"; });
        if (sender) sender.replaceTrack(track);
      });
      tile("me", myName + " (sharing)", s, true);
      track.onended = function () {
        var cam = call && call.stream && call.stream.getVideoTracks()[0];
        if (cam) Object.values(call.peers).forEach(function (peer) {
          var sender = peer.pc.getSenders().find(function (x) {
            return x.track && x.track.kind === "video"; });
          if (sender) sender.replaceTrack(cam);
        });
        if (call) tile("me", myName + " (you)", call.stream, true);
      };
    }).catch(function () { toast("Screen share cancelled."); });
  };
  function roomCode() {
    return "room-" + Math.random().toString(36).slice(2, 10) +
           Date.now().toString(36).slice(-4);
  }

  /* ============================================================ VIDEO GENERATOR
     Homepage card. AI path: ShortsForge on HF ZeroGPU (free, Wan2.2) via
     Gradio queue API — only when that Space is actually deployed/awake.
     Fallback (always works, $0, no GPU): browser motion video from the
     image/prompt via canvas + MediaRecorder, labelled honestly. */
  var SPACE = (window.NEXT_VIDEO_SPACE || "https://jarjar5ar-shortsforge.hf.space")
    .replace(/\/$/, "");
  var genBlob = null, genUrl = null;

  function injectGenerator() {
    if ($("#nxGen")) return;
    var home = $("#view-home"); if (!home) return;
    var card = document.createElement("div");
    card.className = "card"; card.id = "nxGen";
    card.style.cssText = "padding:16px;margin-bottom:14px";
    card.innerHTML =
      "<h3 style='margin:0 0 4px;font-size:16px'>🎬 Make a video</h3>" +
      "<p style='margin:0 0 10px;font-size:13.5px;color:var(--ink2)'>" +
      "Turn a photo + idea into a vertical video, right here. Free.</p>" +
      "<div class='field'><label>Your photo (optional)</label>" +
      "<input type='file' id='nxGenImg' accept='image/*'>" +
      "<div id='nxGenPreview'></div></div>" +
      "<div class='field'><label>What should happen?</label>" +
      "<input id='nxGenPrompt' placeholder='e.g. motorcycle speeds toward camera at sunset'></div>" +
      "<div class='field-row'><div class='field'><label>Style</label>" +
      "<select id='nxGenTpl'><option>Hook zoom</option><option>Product spin</option>" +
      "<option>Come alive</option><option>Action burst</option>" +
      "<option>Before/after reveal</option><option>Loop perfect</option></select></div>" +
      "<div class='field'><label>Seconds</label><select id='nxGenSec'>" +
      "<option>3</option><option>4</option><option>5</option></select></div></div>" +
      "<button class='btn btn-brand' id='nxGenBtn' type='button'>Generate video</button> " +
      "<div id='nxGenState' aria-live='polite' style='font-size:15px;font-weight:700;" +
      "margin-top:10px;min-height:20px'></div>" +
      "<div id='nxGenOut'></div>" +
      "<p class='nx-note'>AI generation runs on free Hugging Face GPU when the " +
      "ShortsForge space is awake (shared quota, can queue). If it's asleep or " +
      "out of quota, NEXT makes a motion video in your browser instead — " +
      "labelled, never faked as AI.</p>";
    var composer = home.querySelector(".composer");
    home.insertBefore(card, composer ? composer.nextSibling : home.firstChild);
    $("#nxGenBtn").onclick = generateVideo;
    $("#nxGenImg").onchange = function () {
      var f = this.files && this.files[0], box = $("#nxGenPreview");
      if (!f) { box.innerHTML = ""; genState(""); return; }
      if (box.dataset.url) URL.revokeObjectURL(box.dataset.url);
      var url = URL.createObjectURL(f); box.dataset.url = url;
      box.innerHTML = "<img alt='Your chosen photo' src='" + url +
        "' style='width:120px;height:160px;object-fit:cover;border-radius:12px;margin-top:8px'>" +
        "<p class='nx-note'>Photo ready: " + escH(f.name) +
        " — now tap Generate video.</p>";
      genState("Photo ready — tap Generate video.");
      $("#nxGenBtn").scrollIntoView({ block: "nearest" });
    };
  }

  function genState(t) { var e = $("#nxGenState"); if (e) e.textContent = t; }

  function generateVideo() {
    var file = $("#nxGenImg").files[0] || null;
    var prompt = $("#nxGenPrompt").value.trim();
    var tpl = $("#nxGenTpl").value, secs = +$("#nxGenSec").value;
    if (!file && !prompt) { genState("👆 Pick a photo or type what should happen first.");
      $("#nxGenOut").innerHTML = "<p class='nx-note'>Nothing to generate yet — " +
        "choose a photo above, type an idea, then tap Generate video.</p>";
      $("#nxGenPrompt").focus(); return; }
    var btn = $("#nxGenBtn"); btn.disabled = true; btn.textContent = "⏳ Working…";
    genState("⏳ Starting — checking free AI GPU (a few seconds)…");
    btn.scrollIntoView({ block: "nearest" });
    var ai = file ? tryAiVideo(file, prompt, tpl, secs)
                  : Promise.reject(new Error("AI needs a photo"));
    ai.catch(function (e) {
      genState("AI GPU unavailable (" + e.message + ") — making motion video here…");
      return browserVideo(file, prompt, tpl, secs);
    }).then(function (r) {
      genBlob = r.blob;
      if (genUrl) URL.revokeObjectURL(genUrl);
      genUrl = URL.createObjectURL(r.blob);
      $("#nxGenOut").innerHTML =
        "<video id='nxGenVid' controls playsinline muted loop autoplay " +
        "preload='auto' src='" + genUrl + "'></video>" +
        "<p class='nx-note'>" + escH(r.label) + "</p>" +
        "<div class='nx-row'><button class='btn btn-ghost btn-sm' id='nxGenPlay'>⏸ Pause</button>" +
        "<button class='btn btn-brand btn-sm' id='nxGenPost'>Post to NEXT</button>" +
        "<a class='btn btn-ghost btn-sm' download='next-video." +
        (r.blob.type.indexOf("mp4") >= 0 ? "mp4" : "webm") +
        "' href='" + genUrl + "'>Download</a></div>";
      genState("✅ Done — preview playing above. Tap Post to NEXT to share it.");
      var vid = $("#nxGenVid"), playBtn = $("#nxGenPlay");
      function syncPlay() { playBtn.textContent = vid.paused ? "▶ Play" : "⏸ Pause"; }
      playBtn.onclick = function () {
        if (vid.paused) { var pr = vid.play();
          if (pr && pr.catch) pr.catch(function () {
            genState("Tap the video itself to play, or Download it below."); }); }
        else vid.pause(); };
      vid.addEventListener("play", syncPlay);
      vid.addEventListener("pause", syncPlay);
      vid.addEventListener("error", function () {
        genState("⚠️ Preview would not play here — Download below still works."); });
      var ap = vid.play();
      if (ap && ap.catch) ap.catch(function () { syncPlay();
        genState("✅ Done — tap ▶ Play to watch your video."); });
      vid.scrollIntoView({ block: "nearest" });
      $("#nxGenPost").onclick = function () {
        this.disabled = true; genState("Posting…");
        var f = new File([genBlob], "next-video." +
          (genBlob.type.indexOf("mp4") >= 0 ? "mp4" : "webm"),
          { type: genBlob.type });
        upload(f, "video").then(function (url) {
          return db.from("posts").insert({ author_id: me.id, kind: "video",
            video_url: url,
            body: (prompt || "New video on NEXT") }).then(function (r2) {
            if (r2.error) throw r2.error; });
        }).then(function () {
          genState("Posted — see it in Watch.");
          toast("Your video is live on NEXT.");
          loadWatch();
          refreshFeed();
        }).catch(function (e) { fail("Posting video", e);
          var pb = $("#nxGenPost"); if (pb) pb.disabled = false;
          genState("Posting failed — tap Post to NEXT to retry."); });
      };
    }).catch(function (e) { fail("Video generator", e);
      genState("Could not make the video — try another photo.");
      $("#nxGenOut").innerHTML = "<p class='nx-note'>" +
        escH((e && e.message) || "Video failed") +
        ". Try a JPG/PNG photo, or generate with words only.</p>"; })
      .then(function () { btn.disabled = false; btn.textContent = "Generate video"; });
  }

  function fetchTimeout(url, opts, ms) {
    if (!window.AbortController) return fetch(url, opts);
    var ctl = new AbortController(), killer = setTimeout(function () {
      ctl.abort(); }, ms || 10000);
    opts = opts || {}; opts.signal = ctl.signal;
    return fetch(url, opts).then(function (r) {
      clearTimeout(killer); return r; }, function (e) {
      clearTimeout(killer);
      throw new Error(e && e.name === "AbortError"
        ? "AI space not responding" : ((e && e.message) || "AI offline")); });
  }
  function tryAiVideo(file, prompt, tpl, secs) {
    // Gradio queue API. Fails fast if the Space is not deployed/awake.
    var fd = new FormData(); fd.append("files", file);
    return fetchTimeout(SPACE + "/gradio_api/upload",
        { method: "POST", body: fd }, 5000)
      .then(function (r) { if (!r.ok) throw new Error("space offline");
        return r.json(); })
      .then(function (paths) {
        genState("AI GPU queued — this can take a minute…");
        return fetchTimeout(SPACE + "/gradio_api/queue/join", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: [
            { path: paths[0], meta: { _type: "gradio.FileData" } },
            tpl, prompt, "9:16 Shorts 480x832", secs, 20, 42, "" ],
            fn_index: 0 }) }, 5000);
      })
      .then(function (r) { if (!r.ok) throw new Error("queue refused");
        return r.json(); })
      .then(function (j) {
        return new Promise(function (resolve, reject) {
          var es = new EventSource(SPACE +
            "/gradio_api/queue/data?session_hash=" + j.event_id);
          var waited = 0;
          var beat = setInterval(function () { waited += 5;
            genState("⏳ AI generating… " + waited + "s (falls back to motion video at 30s)"); }, 5000);
          var killer = setTimeout(function () { clearInterval(beat); es.close();
            reject(new Error("AI timed out")); }, 30000);
          es.onmessage = function (ev) {
            var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
            if (d.msg === "process_completed") {
              clearTimeout(killer); clearInterval(beat); es.close();
              var out = d.output && d.output.data && d.output.data[0];
              var url = out && (out.url || (out.path &&
                SPACE + "/gradio_api/file=" + out.path));
              if (!url) return reject(new Error("no AI output"));
              fetch(url).then(function (r) { return r.blob(); })
                .then(function (blob) { resolve({ blob: blob,
                  label: "AI video — Wan2.2 on free Hugging Face GPU." }); },
                  reject);
            } else if (d.msg === "process_generating" || d.msg === "estimation") {
              genState("AI generating on free GPU…");
            }
          };
          es.onerror = function () { clearTimeout(killer); clearInterval(beat); es.close();
            reject(new Error("AI stream dropped")); };
        });
      });
  }

  function browserVideo(file, prompt, tpl, secs) {
    // Real video, made locally: Ken-Burns / spin / pulse by template.
    return new Promise(function (resolve, reject) {
      var W = 480, H = 832, canvas = document.createElement("canvas");
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext("2d");
      var img = null;
      function draw(t) { // t 0..1, loops: start frame == end frame
        var e = 0.5 - 0.5 * Math.cos(t * Math.PI * 2); // smooth in/out, loops
        var g = ctx.createLinearGradient(0, 0, W, H);
        g.addColorStop(0, "#101c4a"); g.addColorStop(1, "#6d4bd8");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        if (img) {
          // Background layer: same photo, enlarged + darkened, drifts one way.
          var bs = Math.max(W / img.width, H / img.height) * 1.35;
          ctx.save();
          try { ctx.filter = "blur(18px) brightness(.55) saturate(1.2)"; } catch (x) {}
          ctx.drawImage(img, (W - img.width * bs) / 2 - 26 * Math.sin(t * Math.PI * 2),
                        (H - img.height * bs) / 2, img.width * bs, img.height * bs);
          ctx.restore();
          // Foreground subject: fully framed (contain), gentle zoom-in + pan
          // the other way = parallax. Never zooms away, never leaves frame.
          var zoom = tpl === "Action burst" ? 1 + 0.10 * e
                   : tpl === "Product spin" ? 1 + 0.05 * Math.sin(t * Math.PI * 2)
                   : 1 + 0.09 * e;
          var fs = Math.min(W / img.width, H / img.height) * zoom;
          var fw = img.width * fs, fh = img.height * fs;
          var panX = (tpl === "Hook zoom" ? 14 : 22) * Math.sin(t * Math.PI * 2);
          var panY = -16 * e + 8 * Math.sin(t * Math.PI * 2);
          if (tpl === "Action burst") { // small energetic shake, subject stays put
            panX += 5 * Math.sin(t * Math.PI * 14) * e;
            panY += 4 * Math.cos(t * Math.PI * 12) * e;
          }
          ctx.save();
          ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = 34;
          ctx.translate(W / 2 + panX, H / 2 + panY);
          if (tpl === "Product spin")
            ctx.rotate(0.07 * Math.sin(t * Math.PI * 2)); // sway, never flips away
          if (tpl === "Come alive")
            ctx.scale(1 + 0.015 * Math.sin(t * Math.PI * 4),
                      1 + 0.015 * Math.sin(t * Math.PI * 4)); // breathing
          ctx.drawImage(img, -fw / 2, -fh / 2, fw, fh);
          ctx.restore();
          // Moving light sweep across the subject.
          var lx = -W * 0.4 + (W * 1.8) * t;
          var lg = ctx.createLinearGradient(lx, 0, lx + W * 0.45, H);
          lg.addColorStop(0, "rgba(255,255,255,0)");
          lg.addColorStop(0.5, "rgba(255,255,255,.14)");
          lg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H);
          if (tpl === "Before/after reveal") {
            ctx.fillStyle = "rgba(255,255,255," + (0.22 * Math.sin(t * Math.PI)) + ")";
            ctx.fillRect(0, 0, W * e, H);
          }
        }
        // Drifting sparkles for life (deterministic, loop-safe).
        ctx.fillStyle = "rgba(255,255,255,.75)";
        for (var i = 0; i < 26; i++) {
          var sx = ((i * 173) % W) + 18 * Math.sin(t * Math.PI * 2 + i);
          var sy = ((i * 311 + t * H * (0.25 + (i % 5) * 0.06)) % H);
          ctx.beginPath(); ctx.arc(sx, sy, 1.6 + (i % 3), 0, 7); ctx.fill();
        }
        if (prompt) { // caption slides up + fades in, holds, loops clean
          var words = prompt.split(/\s+/), lines = [""];
          words.forEach(function (w) {
            if ((lines[lines.length - 1] + " " + w).length > 22) lines.push(w);
            else lines[lines.length - 1] += (lines[lines.length - 1] ? " " : "") + w;
          });
          lines = lines.slice(0, 4);
          var rise = 34 * (1 - Math.min(1, t * 4));
          var alpha = Math.min(1, t * 4) * (t > 0.92 ? (1 - t) / 0.08 : 1);
          ctx.save(); ctx.globalAlpha = Math.max(0, alpha);
          ctx.fillStyle = "rgba(5,10,28,.62)";
          var bh = lines.length * 44 + 26;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(24, H - 92 - bh + rise, W - 48, bh, 18);
          else ctx.rect(24, H - 92 - bh + rise, W - 48, bh);
          ctx.fill();
          ctx.font = "800 33px system-ui"; ctx.textAlign = "center";
          ctx.fillStyle = "#fff";
          lines.forEach(function (ln, i) {
            ctx.fillText(ln, W / 2, H - 92 - bh + rise + 48 + i * 44); });
          ctx.restore();
        }
        ctx.font = "800 22px system-ui"; ctx.textAlign = "left";
        ctx.fillStyle = "rgba(255,255,255,.92)"; ctx.fillText("NEXT", 18, 38);
      }
      function record() {
        var stream = canvas.captureStream(30);
        var mime = ["video/mp4", "video/webm;codecs=vp9", "video/webm"]
          .find(function (m) { return window.MediaRecorder &&
                                 MediaRecorder.isTypeSupported(m); });
        if (!mime) return reject(new Error("browser cannot record video"));
        var rec;
        try { rec = new MediaRecorder(stream,
          { mimeType: mime, videoBitsPerSecond: 4000000 }); }
        catch (e) { try { rec = new MediaRecorder(stream); }
          catch (e2) { return reject(new Error("browser cannot record video")); } }
        var chunks = [];
        rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
        rec.onerror = function () {
          reject(new Error("video recording failed on this phone")); };
        rec.onstop = function () {
          var blob = new Blob(chunks,
            { type: (rec.mimeType || mime).split(";")[0] });
          if (!blob.size) return reject(
            new Error("video recording came out empty — try again"));
          resolve({ blob: blob,
            label: "Motion video made in your browser — your photo with pan, zoom and parallax (not AI; AI GPU was unavailable)." }); };
        draw(0);
        rec.start(200);
        var t0 = performance.now();
        (function frame(now) {
          var t = Math.min(1, (now - t0) / (secs * 1000));
          draw(t); genState("Making video… " + Math.round(t * 100) + "%");
          if (t < 1) requestAnimationFrame(frame); else rec.stop();
        })(t0);
      }
      if (!file) { record(); return; }
      genState("Loading your photo…");
      var url = URL.createObjectURL(file);
      img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); record(); };
      img.onerror = function () {
        // Samsung HEIC etc: try the browser bitmap decoder before giving up.
        if (window.createImageBitmap) {
          createImageBitmap(file).then(function (bmp) {
            img = bmp; URL.revokeObjectURL(url); record();
          }).catch(function () { URL.revokeObjectURL(url);
            reject(new Error("that photo format would not load — try JPG/PNG")); });
        } else { URL.revokeObjectURL(url);
          reject(new Error("photo would not load — try JPG/PNG")); } };
      img.src = url;
    });
  }

  /* ============================================================ MESSAGES */
  function loadPeople() {
    return db.from("profiles").select("id,display_name,username,color,location,bio")
      .order("created_at", { ascending: false }).limit(200)
      .then(function (r) { if (r.error) throw r.error; remember(r.data); });
  }
  function loadConvos() {
    return db.from("conversation_members").select("conversation_id,last_read_at")
      .eq("user_id", me.id)
      .then(function (r) {
        if (r.error) throw r.error;
        var ids = r.data.map(function (x) { return x.conversation_id; });
        var readAt = {}; r.data.forEach(function (x) {
          readAt[x.conversation_id] = x.last_read_at; });
        if (!ids.length) { convos = [];
          return loadPeople().then(renderConvoList, renderConvoList); }
        return Promise.all([
          db.from("conversations").select("*").in("id", ids)
            .order("last_message_at", { ascending: false }),
          db.from("conversation_members").select("conversation_id,user_id")
            .in("conversation_id", ids),
          db.from("messages").select("*").in("conversation_id", ids)
            .order("created_at", { ascending: false }).limit(1000)
        ]).then(function (rs) {
          rs.forEach(function (x) { if (x.error) throw x.error; });
          convoMembers = {};
          rs[1].data.forEach(function (m) {
            (convoMembers[m.conversation_id] =
              convoMembers[m.conversation_id] || []).push(m.user_id); });
          var last = {}, unread = {};
          rs[2].data.forEach(function (m) {
            if (!last[m.conversation_id]) last[m.conversation_id] = m;
            if (m.sender_id !== me.id &&
                m.created_at > (readAt[m.conversation_id] || ""))
              unread[m.conversation_id] = (unread[m.conversation_id] || 0) + 1;
          });
          convos = rs[0].data.map(function (c) {
            c._last = last[c.id]; c._unread = unread[c.id] || 0; return c; });
          renderConvoList(); updateMsgBadge();
          if (activeConvoId) renderChatReal();
        });
      }).catch(function (e) { tablesOk = false; fail("Loading messages", e);
        var el = $("#convoList");
        if (el) { el.innerHTML =
          "<div class='card empty' style='margin:12px'><b>Chats could not load</b>" +
          escH((e && e.message) || "try again") +
          "<br><button class='btn btn-brand btn-sm' id='nxChatRetry' " +
          "style='margin-top:10px'>Retry</button></div>";
          $("#nxChatRetry").onclick = loadConvos; } });
  }
  function convoTitle(c) {
    if (c.title) return c.title;
    var others = (convoMembers[c.id] || []).filter(function (u) { return u !== me.id; });
    return others.map(function (u) { return person(u).name; }).join(", ") || "Chat";
  }
  function renderConvoList() {
    var el = $("#convoList"); if (!el) return;
    el.innerHTML =
      "<div style='padding:12px;display:flex;gap:8px'>" +
      "<button class='btn btn-brand btn-sm' id='nxNewChat'>New chat</button>" +
      "<button class='btn btn-ghost btn-sm' id='nxNewGroup'>Group chat</button></div>" +
      (convos.length ? convos.map(function (c) {
        var title = convoTitle(c);
        var p = { name: title, initials: initials(title), color: "c2" };
        return "<button class='convo" + (c.id === activeConvoId ? " active" : "") +
          "' data-nx-convo='" + c.id + "'>" + avatarHTML(p, "av-48") +
          "<span class='who'><span class='top'><b>" + escH(title) + "</b><time>" +
          (c._last ? ago(c._last.created_at) : "") + "</time></span><p class='" +
          (c._unread ? "unread" : "") + "'>" +
          escH(c._last ? (c._last.sender_id === me.id ? "You: " : "") + c._last.body
                       : "Say hello") + "</p></span>" +
          (c._unread ? "<span class='unread-dot'></span>" : "") + "</button>";
      }).join("")
      : "<div class='card empty' style='margin:12px'><b>No chats yet</b>" +
        "Start one below, or invite your people to NEXT.</div>" +
        Object.values(people).filter(function (p) {
          return p.id !== me.id; }).slice(0, 30).map(function (p) {
          return "<button class='convo' data-nx-msg='" + p.id + "'>" +
            avatarHTML({ name: p.display_name,
              initials: initials(p.display_name), color: p.color || "c2" },
              "av-48") + "<span class='who'><span class='top'><b>" +
            escH(p.display_name) + "</b></span><p>Tap to message</p></span></button>";
        }).join("") +
        "<div style='padding:12px'><button class='btn btn-ghost btn-sm' " +
        "id='nxInviteChat'>Copy invite link</button></div>");
    $("#nxNewChat").onclick = function () { pickPeople(false); };
    $("#nxNewGroup").onclick = function () { pickPeople(true); };
    var inv = $("#nxInviteChat");
    if (inv) inv.onclick = function () {
      copyText(location.origin + location.pathname,
        "Invite link copied — send it to your people."); };
  }
  function updateMsgBadge() {
    var n = convos.reduce(function (a, c) { return a + (c._unread || 0); }, 0);
    ["msgBadge", "msgBadgeM"].forEach(function (id) {
      var e = document.getElementById(id);
      if (e) { e.textContent = n; e.classList.toggle("hide", n === 0); } });
  }
  function pickPeople(group, presetTitle, presetBody) {
    loadPeople().then(function () {
      var others = Object.values(people).filter(function (p) { return p.id !== me.id; });
      if (!others.length) {
        openModal("<h3>No other members yet</h3><p>Invite somebody to NEXT, " +
          "then you can chat face-to-face here.</p><div class='nx-row'>" +
          "<button class='btn btn-brand' id='nxInviteOnly'>Copy invite link</button>" +
          "<button class='btn btn-ghost' id='nxCancel2'>Close</button></div>");
        $("#nxCancel2").onclick = closeModal;
        $("#nxInviteOnly").onclick = function () {
          copyText(location.origin + location.pathname,
            "Invite link copied — send it to your people."); };
        return; }
      openModal("<h3>" + (group ? "New group chat" : "New chat") + "</h3>" +
        (group ? field("title", "Group name", "placeholder='e.g. Trail Crew'") : "") +
        others.map(function (p) {
          return "<label class='nx-pick'><input type='" +
            (group ? "checkbox" : "radio") + "' name='who' value='" + p.id +
            "' style='width:auto'> <b>" + escH(p.display_name) + "</b><span>" +
            escH(p.username ? "@" + p.username : "") + "</span></label>";
        }).join("") +
        "<div class='nx-row'><button class='btn btn-brand' id='nxStartChat'>Start chat</button>" +
        "<button class='btn btn-ghost' id='nxCancel2'>Cancel</button></div>");
      $("#nxCancel2").onclick = closeModal;
      $("#nxStartChat").onclick = function () {
        var picked = $$("input[name=who]:checked", modal)
          .map(function (i) { return i.value; });
        if (!picked.length) { toast("Pick at least one person."); return; }
        var title = group ? ($("input[name=title]", modal).value.trim() || "Group chat") : null;
        closeModal();
        createConvo(picked, title, presetBody);
      };
    }).catch(function (e) { fail("Loading people", e); });
  }
  function createConvo(memberIds, title, firstBody) {
    // Reuse an existing 1-1 chat with the same person.
    if (!title && memberIds.length === 1) {
      var existing = convos.find(function (c) {
        var m = convoMembers[c.id] || [];
        return !c.is_group && m.length === 2 && m.indexOf(memberIds[0]) >= 0; });
      if (existing) { openConvo(existing.id, firstBody); return Promise.resolve(); }
    }
    if (!title && memberIds.length === 1 && window.NEXT_MESSAGE_GATE &&
        !createConvo._gated) {
      return window.NEXT_MESSAGE_GATE(memberIds[0]).then(function (ok) {
        if (!ok) return;
        createConvo._gated = true;
        var p = createConvo(memberIds, title, firstBody);
        createConvo._gated = false;
        return p;
      });
    }
    return db.from("conversations").insert({
        title: title, is_group: memberIds.length > 1 || !!title,
        created_by: me.id }).select("*").single()
      .then(function (r) {
        if (r.error) throw r.error;
        var rows = [me.id].concat(memberIds).map(function (u) {
          return { conversation_id: r.data.id, user_id: u }; });
        return db.from("conversation_members").insert(rows)
          .then(function (r2) { if (r2.error) throw r2.error;
            return loadConvos().then(function () {
              openConvo(r.data.id, firstBody); }); });
      }).catch(function (e) { fail("Starting chat", e); });
  }
  function openConvo(id, presetBody) {
    activeConvoId = id;
    showView("messages");
    renderConvoList(); renderChatReal();
    db.from("conversation_members")
      .update({ last_read_at: new Date().toISOString() })
      .eq("conversation_id", id).eq("user_id", me.id)
      .then(function () { loadConvos(); });
    if (window.innerWidth < 760) {
      var cl = $("#convoList"), cw = $("#chatWrap"), cb = $("#chatBack");
      if (cl) cl.classList.add("hide");
      if (cw) cw.classList.add("open");
      if (cb) cb.style.display = "grid";
    }
    var ci = $("#chatInput");
    if (ci) { if (presetBody) ci.value = presetBody;
      if (window.innerWidth >= 760) ci.focus(); }
  }
  function renderChatReal() {
    var c = convos.find(function (x) { return x.id === activeConvoId; });
    if (!c) return;
    var title = convoTitle(c);
    $("#chatAvatar").innerHTML = avatarHTML(
      { name: title, initials: initials(title), color: "c2" }, "av-40");
    $("#chatName").textContent = title;
    var members = convoMembers[c.id] || [];
    $("#chatStatus").textContent = c.is_group
      ? members.length + " members · tap video for group face-to-face"
      : "Tap video for face-to-face";
    db.from("messages").select("*").eq("conversation_id", c.id)
      .order("created_at", { ascending: false }).limit(200)
      .then(function (r) {
        if (r.error) throw r.error;
        r.data.reverse();
        $("#chatBody").innerHTML = r.data.length ? r.data.map(function (m) {
          return "<div class='msg " + (m.sender_id === me.id ? "me" : "them") + "'>" +
            (c.is_group && m.sender_id !== me.id
              ? "<b style='font-size:12px;display:block'>" +
                escH(person(m.sender_id).name) + "</b>" : "") +
            escH(m.body) + "<time>" + timeOf(m.created_at) + "</time></div>";
        }).join("") : "<div class='card empty'><b>No messages yet</b>Say hello.</div>";
        var b = $("#chatBody"); b.scrollTop = b.scrollHeight;
      }).catch(function (e) { fail("Loading chat", e); });
  }
  function sendChat(text) {
    if (!activeConvoId) { toast("Pick a chat first — New chat, top left."); return; }
    db.from("messages").insert({ conversation_id: activeConvoId,
      sender_id: me.id, body: text.slice(0, 2000) })
      .then(function (r) { if (r.error) throw r.error;
        renderChatReal(); loadConvos(); })
      .catch(function (e) { fail("Sending message", e);
        var ci = $("#chatInput"); if (ci && !ci.value) ci.value = text; });
  }
  function callConvo(video) {
    var c = convos.find(function (x) { return x.id === activeConvoId; });
    if (!c) { toast("Open a chat first, then tap call."); return; }
    var others = (convoMembers[c.id] || []).filter(function (u) { return u !== me.id; });
    startCall({ room: "convo-" + c.id, video: video,
      title: (video ? "Video" : "Voice") + " · " + convoTitle(c),
      invite: others });
  }

  /* ============================================================ SECTIONS */
  function emptyCard(t, s) {
    return "<div class='card empty' style='grid-column:1/-1'><b>" + escH(t) +
           "</b>" + escH(s) + "</div>"; }

  function loadGroups() {
    return Promise.all([
      db.from("groups").select("*").order("created_at", { ascending: false }),
      db.from("group_members").select("group_id,user_id")
    ]).then(function (rs) {
      rs.forEach(function (r) { if (r.error) throw r.error; });
      var counts = {}, mine = {};
      rs[1].data.forEach(function (m) { counts[m.group_id] = (counts[m.group_id] || 0) + 1;
        if (m.user_id === me.id) mine[m.group_id] = true; });
      groups = rs[0].data;
      $("#groupGrid").innerHTML = groups.length ? groups.map(function (g) {
        return "<div class='card group-card'><div class='group-top'>" +
          "<span class='group-ico' style='background:" + escH(g.color || "#2451e6") + "'>" +
          icon("users") + "</span><div><h3>" + escH(g.name) + "</h3>" +
          "<span class='meta'>" + (counts[g.id] || 0) + " members</span></div>" +
          "<span style='flex:1'></span><span class='privacy'>" + escH(g.is_private ? "Private" : "Public") +
          "</span></div><p>" + escH(g.description) + "</p>" +
          "<button class='btn " + (mine[g.id] ? "btn-ghost" : "btn-brand") +
          " btn-sm' data-nx-join='" + g.id + "'>" +
          (mine[g.id] ? "Joined ✓ — tap to leave" : "Join group") + "</button></div>";
      }).join("") : emptyCard("No communities yet",
        "Create the first one — button up top.");
    }).catch(function (e) { fail("Loading communities", e); });
  }

  function loadMarket() {
    return db.from("listings").select("*").eq("status", "active")
      .order("created_at", { ascending: false }).limit(100)
      .then(function (r) {
        if (r.error) throw r.error;
        listings = r.data;
        $("#catRow").innerHTML = CATS.map(function (c) {
          return "<button class='mode-tab" + (c === activeCat ? " active" : "") +
            "' data-nx-cat='" + escH(c) + "'>" + escH(c) + "</button>"; }).join("");
        var list = listings.filter(function (l) {
          return activeCat === "All" || l.category === activeCat; })
          .sort(function (a, b) {
            var fa = a.featured && (!a.featured_until ||
              new Date(a.featured_until) > new Date()) ? 1 : 0;
            var fb = b.featured && (!b.featured_until ||
              new Date(b.featured_until) > new Date()) ? 1 : 0;
            return fb - fa; });
        $("#shopGrid").innerHTML = list.length ? list.map(function (l) {
          return "<div class='card listing'><div class='thumb'>" +
            (l.image_url ? "<img src='" + escH(l.image_url) + "' alt='' loading='lazy'>"
              : "<span class='tile' style='background:#2451e6;display:grid'>" +
                icon("store") + "</span>") + "</div><div class='l-body'>" +
            "<span class='price'>" + (l.featured && (!l.featured_until ||
              new Date(l.featured_until) > new Date()) ? "⭐ " : "") +
            (Number(l.price_cents || 0) === 0 ? "Free" : "$" + (Number(l.price_cents) / 100)) +
            "</span><span class='l-title'>" + escH(l.title) + "</span>" +
            "<span class='l-meta'>" + escH(l.category || "Services") + "<br>" +
            escH(l.location || "") + "</span>" +
            (l.seller_id === me.id
              ? "<button class='btn btn-ghost btn-sm' data-nx-sold='" + l.id +
                "' style='margin-top:9px;width:100%'>Mark sold</button>"
              : "<button class='btn btn-ghost btn-sm' data-nx-seller='" + l.id +
                "' style='margin-top:9px;width:100%'>Message seller</button>") +
            "</div></div>";
        }).join("") : emptyCard("Nothing listed yet",
          "Sell something — button up top. Free, no fees.");
      }).catch(function (e) { fail("Loading Marketplace", e); });
  }

  function loadEvents() {
    if (!$("#nxCreateEvent")) {
      var head = $("#view-events .view-head");
      var b = document.createElement("button");
      b.id = "nxCreateEvent"; b.className = "btn btn-brand btn-sm";
      b.textContent = "Create event";
      head.appendChild(b);
      b.onclick = function () {
        modalForm("Create event",
          field("title", "Event name", "required placeholder='e.g. Food Truck Night'") +
          field("when", "Date & time", "type='datetime-local' required") +
          field("place", "Place", "placeholder='Philadelphia, PA'"),
          "Publish event", function (fd) {
            db.from("events").insert({ host_id: me.id,
              title: fd.get("title"), location: fd.get("place"),
              starts_at: new Date(fd.get("when")).toISOString() })
              .then(function (r) { if (r.error) throw r.error;
                closeModal(); toast("Event published."); loadEvents(); })
              .catch(function (e) { fail("Creating event", e); });
          });
      };
    }
    return Promise.all([
      db.from("events").select("*")
        .gte("starts_at", new Date(Date.now() - 864e5).toISOString())
        .order("starts_at", { ascending: true }).limit(50),
      db.from("event_rsvps").select("*")
    ]).then(function (rs) {
      rs.forEach(function (r) { if (r.error) throw r.error; });
      events = rs[0].data;
      var counts = {}, mine = {};
      rs[1].data.forEach(function (x) {
        counts[x.event_id + x.status] = (counts[x.event_id + x.status] || 0) + 1;
        if (x.user_id === me.id) mine[x.event_id] = x.status; });
      $("#eventGrid").innerHTML = events.length ? events.map(function (ev) {
        var d = new Date(ev.starts_at);
        return "<div class='card event-card'><div class='tile-head' " +
          "style='background:#2451e6'>" + escH(ev.title.slice(0, 24)) + "</div>" +
          "<div class='event-body'><span class='date'>" +
          escH(d.toLocaleString([], { weekday: "short", month: "short",
            day: "numeric", hour: "numeric", minute: "2-digit" })) + "</span>" +
          "<h3>" + escH(ev.title) + "</h3><p>" + escH(ev.location || "") + "</p><p>" +
          (counts[ev.id + "going"] || 0) + " going · " +
          (counts[ev.id + "interested"] || 0) + " interested</p>" +
          "<div class='event-actions'>" +
          ["going", "interested"].map(function (s) {
            return "<button class='btn " +
              (mine[ev.id] === s ? "btn on" : s === "going" ? "btn-brand" : "btn-ghost") +
              " btn-sm' data-nx-rsvp='" + s + "' data-nx-ev='" + ev.id + "'>" +
              (mine[ev.id] === s ? (s === "going" ? "Going ✓" : "Interested ✓")
                                 : (s === "going" ? "Going" : "Interested")) +
              "</button>"; }).join("") + "</div></div></div>";
      }).join("") : emptyCard("No events yet", "Create the first one — button up top.");
    }).catch(function (e) { fail("Loading events", e); });
  }

  function loadNotifs() {
    return db.from("notifications").select("*").eq("user_id", me.id)
      .order("created_at", { ascending: false }).limit(50)
      .then(function (r) {
        if (r.error) throw r.error;
        notifs = r.data;
        var icons = { like: "heart", comment: "comment", follow: "users",
                      message: "chat", live: "live" };
        $("#notifList").innerHTML = notifs.length ? notifs.map(function (n) {
          var p = person(n.actor_id);
          return "<div class='notif" + (n.read_at ? "" : " unread") + "'>" +
            avatarHTML(p, "av-48") + "<span><p>" + escH(n.body) + "</p><time>" +
            ago(n.created_at) + " ago</time></span></div>";
        }).join("") : "<div class='card empty'><b>All caught up</b>" +
          "Likes, comments, follows and live alerts land here.</div>";
        var unread = notifs.filter(function (n) { return !n.read_at; }).length;
        var nb = $("#notifBadge");
        if (nb) { nb.textContent = unread; nb.classList.toggle("hide", !unread); }
      }).catch(function (e) { fail("Loading notifications", e); });
  }

  function loadBiz() {
    return Promise.all([
      db.from("business_pages").select("*").eq("owner_id", me.id),
      db.from("ads").select("*").eq("owner_id", me.id)
        .order("created_at", { ascending: false })
    ]).then(function (rs) {
      rs.forEach(function (r) { if (r.error) throw r.error; });
      bizPages = rs[0].data; ads = rs[1].data;
      $("#statReach").textContent = ads.length;
      $("#statReach").nextElementSibling.textContent = "Your ads";
      $("#statClicks").textContent =
        ads.reduce(function (a, x) { return a + (x.clicks || 0); }, 0);
      $("#statClicks").nextElementSibling.textContent = "Ad clicks";
      $("#statLeads").textContent = bizPages.length;
      $("#statLeads").nextElementSibling.textContent = "Business pages";
      $("#bizList").innerHTML =
        (bizPages.length ? bizPages.map(function (p) {
          return "<div class='biz-row'>" + avatarHTML(
            { name: p.name, initials: initials(p.name), color: "c5" }, "av-48") +
            "<div class='who'><b>" + escH(p.name) + "</b><span>" +
            escH(p.about || "Business page") + "</span></div>" +
            "<button class='btn btn-ghost btn-sm' data-nx-biz='" + p.id +
            "'>Manage</button></div>";
        }).join("") : "<div class='card empty' style='margin:12px'>" +
          "<b>No business page yet</b>Create one below — free.</div>") +
        "<div style='padding:12px'><button class='btn btn-brand btn-sm' " +
        "id='nxNewBiz'>Create business page</button></div>" +
        (ads.length ? "<h3 style='margin:6px 14px;font-size:15px'>Your ads</h3>" +
          ads.map(function (a) {
            return "<div class='biz-row'><div class='who'><b>" + escH(a.biz_name) +
              "</b><span>" + escH(a.body) + " · " + a.clicks + " clicks · " +
              (a.active ? "live in feed" : "paused") + "</span></div>" +
              "<button class='btn btn-ghost btn-sm' data-nx-ad-toggle='" + a.id +
              "'>" + (a.active ? "Pause" : "Resume") + "</button></div>";
          }).join("") : "");
      $("#nxNewBiz").onclick = function () {
        modalForm("Create business page",
          field("name", "Business name", "required placeholder='e.g. Quarter Turn Garage'") +
          field("about", "What do you do?", "placeholder='Motorcycle repair, Philly'"),
          "Create page", function (fd) {
            db.from("business_pages").insert({ owner_id: me.id,
              name: fd.get("name"), about: fd.get("about") })
              .then(function (r) { if (r.error) throw r.error;
                closeModal(); toast("Business page live."); loadBiz(); })
              .catch(function (e) { fail("Creating page", e); });
          });
      };
    }).catch(function (e) { fail("Loading business", e); });
  }

  function loadWatch() {
    return Promise.all([
      db.from("live_sessions").select("*").is("ended_at", null)
        .order("started_at", { ascending: false }).limit(20),
      db.from("posts").select("id,author_id,body,video_url,created_at")
        .eq("kind", "video").not("video_url", "is", null).is("deleted_at", null)
        .order("created_at", { ascending: false }).limit(30)
    ]).then(function (rs) {
      rs.forEach(function (r) { if (r.error) throw r.error; });
      var lives = rs[0].data.filter(function (l) {
        return Date.now() - new Date(l.started_at) < 6 * 3600e3; });
      $("#liveStrip").innerHTML = lives.length ? lives.map(function (l) {
        return "<button class='card live-card' data-nx-live='" + escH(l.room) +
          "' data-nx-live-title='" + escH(l.title) + "'>" +
          "<span class='thumb' style='display:block;min-height:120px;background:#16265c'>" +
          "<span class='live-pill'>LIVE</span></span>" +
          "<span class='lc-body' style='display:block'><b>" + escH(l.title) +
          "</b><span>" + escH(person(l.host_id).name) + " · tap to watch & talk</span>" +
          "</span></button>";
      }).join("") : emptyCard("Nobody live right now",
        "Tap Go live — your camera, face-to-face with whoever joins.");
      $("#videoGrid").innerHTML = rs[1].data.length ? rs[1].data.map(function (v) {
        return "<div class='card video-card'><video controls playsinline " +
          "preload='metadata' src='" + escH(v.video_url) +
          "' style='width:100%;aspect-ratio:9/12;object-fit:cover;background:#000'></video>" +
          "<div class='v-body'>" + avatarHTML(person(v.author_id), "av-40") +
          "<div><b>" + escH(v.body) + "</b><span>" +
          escH(person(v.author_id).name) + " · " + ago(v.created_at) +
          " ago</span></div></div></div>";
      }).join("") : emptyCard("No videos yet",
        "Make one with the video generator on Home.");
    }).catch(function (e) { fail("Loading Watch", e); });
  }

  function loadStories() {
    return db.from("stories").select("*").gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }).limit(30)
      .then(function (r) {
        if (r.error) throw r.error;
        STORIES.length = 0;
        STORIES.push({ who: "me", label: "Your story", add: true });
        r.data.forEach(function (s) {
          STORIES.push({ who: s.author_id === me.id ? "me" : s.author_id,
                         img: s.image_url, alt: "Story" });
          if (!PEOPLE[s.author_id]) remember([{ id: s.author_id,
            display_name: person(s.author_id).name }]);
        });
        renderStories();
      }).catch(function (e) { console.warn("[NEXT] stories", e); });
  }

  function goLive() {
    modalForm("Go live",
      field("title", "Live title", "placeholder='e.g. Garage Q&A — ask me anything'"),
      "Start live", function (fd) {
        closeModal();
        var room = roomCode(), title = fd.get("title") || "Live on NEXT";
        db.from("live_sessions").insert({ host_id: me.id, room: room, title: title })
          .select("*").single()
          .then(function (r) {
            if (r.error) throw r.error;
            db.from("posts").insert({ author_id: me.id, kind: "live",
              body: "🔴 LIVE now: " + title +
                " — open Watch on NEXT and tap my live to join face-to-face." })
              .then(function () {});
            return startCall({ room: room, title: "🔴 " + title,
                               video: true, liveId: r.data.id });
          }).then(function () { loadWatch(); })
          .catch(function (e) { fail("Going live", e); });
      });
  }

  /* ============================================================ SEARCH */
  function realSearch() {
    var q = $("#searchInput").value.trim();
    if (!q) { showView("home"); return; }
    showView("search");
    $("#searchTitle").textContent = "Results for “" + q + "”";
    var like = "%" + q.replace(/[%_,()]/g, "") + "%";
    Promise.all([
      db.from("profiles").select("*").or("display_name.ilike." + like + ",username.ilike." + like).limit(10),
      db.from("posts").select("id,body,author_id,created_at")
        .ilike("body", like).order("created_at", { ascending: false }).limit(10),
      db.from("groups").select("*").or("name.ilike." + like + ",description.ilike." + like).limit(10),
      db.from("listings").select("*").ilike("title", like)
        .eq("status", "active").limit(10),
      db.from("follows").select("followee_id").eq("follower_id", me.id),
      db.from("group_members").select("group_id").eq("user_id", me.id)
    ]).then(function (rs) {
      rs.slice(0, 4).forEach(function (r) { if (r.error) throw r.error; });
      var followingIds = {}, joinedIds = {};
      ((rs[4] && rs[4].data) || []).forEach(function (x) {
        followingIds[x.followee_id] = 1; });
      ((rs[5] && rs[5].data) || []).forEach(function (x) {
        joinedIds[x.group_id] = 1; });
      if (window.NEXT_RANK_SEARCH) {
        rs[0].data = window.NEXT_RANK_SEARCH(q, rs[0].data.map(function (p) {
          return Object.assign({ name: p.display_name }, p); }));
        rs[1].data = window.NEXT_RANK_SEARCH(q, rs[1].data);
        rs[2].data = window.NEXT_RANK_SEARCH(q, rs[2].data.map(function (g) {
          return Object.assign({ name: g.name }, g); }));
        rs[3].data = window.NEXT_RANK_SEARCH(q, rs[3].data);
      }
      remember(rs[0].data);
      var html = "";
      if (rs[0].data.length) html += "<div class='sr-section'><h3>People</h3>" +
        "<div class='card' style='padding:6px 14px'>" + rs[0].data.map(function (p) {
          return "<div class='person-row'>" + avatarHTML(person(p.id), "av-40") +
            "<div class='who'><b>" + escH(p.display_name) + "</b><span>" +
            escH(p.username ? "@" + p.username : "NEXT member") + "</span></div>" +
            (p.id === me.id ? "" :
              "<button class='btn btn-brand btn-sm' data-nx-msg='" + p.id +
              "'>Message</button> <button class='btn btn-ghost btn-sm' " +
              "data-real-follow='" + p.id + "'>" +
              (followingIds[p.id] ? "Following" : "Follow") + "</button>") + "</div>";
        }).join("") + "</div></div>";
      if (rs[1].data.length) html += "<div class='sr-section'><h3>Posts</h3>" +
        rs[1].data.map(function (p) {
          return "<div class='card' style='padding:14px;margin-bottom:10px'><b>" +
            escH(person(p.author_id).name) + "</b><p style='margin:6px 0 0'>" +
            escH(p.body) + "</p></div>"; }).join("") + "</div>";
      if (rs[2].data.length) html += "<div class='sr-section'><h3>Communities</h3>" +
        rs[2].data.map(function (g) {
          return "<div class='card' style='padding:14px;margin-bottom:10px'><b>" +
            escH(g.name) + "</b><p style='margin:6px 0'>" + escH(g.description) +
            "</p><button class='btn " +
            (joinedIds[g.id] ? "btn-ghost" : "btn-brand") +
            " btn-sm' data-nx-join='" + g.id + "'>" +
            (joinedIds[g.id] ? "Joined ✓ — tap to leave" : "Join group") +
            "</button></div>"; }).join("") + "</div>";
      if (rs[3].data.length) html += "<div class='sr-section'><h3>Marketplace</h3>" +
        rs[3].data.map(function (l) {
          return "<div class='card' style='padding:14px;margin-bottom:10px'><b>" +
            escH(l.title) + "</b> — " + (Number(l.price_cents || 0) === 0 ? "Free" : "$" + (Number(l.price_cents) / 100)) +
            (l.seller_id === me.id
              ? "<br><span class='nx-note'>Your listing</span>"
              : "<br><button class='btn btn-ghost btn-sm' data-nx-seller='" + l.id +
                "' data-nx-seller-id='" + l.seller_id +
                "' data-nx-seller-title='" + escH(l.title) +
                "' style='margin-top:8px'>Message seller</button>") +
            "</div>"; }).join("") + "</div>";
      $("#searchResults").innerHTML = html ||
        emptyCard("No matches for “" + q + "”", "Try a name, group or listing.");
    }).catch(function (e) { fail("Search", e); });
  }

  /* ============================================================ INTERCEPTS
     Capture phase: real handlers run, demo toast handlers never fire. */
  function stop(e) { e.stopPropagation(); e.preventDefault(); }

  document.addEventListener("click", function (e) {
    if (!me) return;
    var t;
    // comment toggle: demo handler looks posts up by numeric id, real ids are
    // UUIDs, so it silently did nothing. Fix here.
    if ((t = e.target.closest("[data-act='comment']"))) {
      stop(e);
      var card = t.closest("[data-post]");
      var box = card && card.querySelector("[data-comments]");
      if (box) { box.classList.toggle("open");
        if (box.classList.contains("open")) box.querySelector("input").focus(); }
      return;
    }
    if ((t = e.target.closest("[data-composer-act]"))) {
      stop(e);
      var act = t.dataset.composerAct;
      if (act === "live") { goLive(); return; }
      toast(act === "photo" ? "Pick a photo…" : "Pick a video…");
      pickFile(act === "photo" ? "image/*" : "video/*").then(function (f) {
        if (!f) {
          toast("No " + act + " picked — tap " +
            (act === "photo" ? "Photo" : "Video") + " to try again.");
          return;
        }
        toast("Uploading " + act + "…");
        var aud = "public";
        upload(f, act).then(function (url) {
          var textEl = $("#composerText");
          var text = (textEl ? textEl.value.trim() : "") ||
            (act === "photo" ? "New photo" : "New video");
          var audEl2 = $("#nxAudience");
          aud = audEl2 ? audEl2.value : "public";
          var row = { author_id: me.id, body: text, audience: aud,
                      kind: act === "video" ? "video" : "post" };
          if (act === "photo") row.image_url = url; else row.video_url = url;
          return db.from("posts").insert(row).then(function (r) {
            if (r.error) throw r.error; });
        }).then(function () {
          var textEl2 = $("#composerText");
          if (textEl2) textEl2.value = "";
          toast(aud === "public"
            ? "Posted — everybody on NEXT can see it."
            : "Posted to your " + aud + " audience.");
          // Photo posts live in the feed; video also belongs in Watch.
          // (Was loadWatch() only, so a posted photo never appeared.)
          refreshFeed();
          if (act === "video") loadWatch();
        }).catch(function (err) { fail("Posting " + act, err); });
      }).catch(function (err) { fail("Picking " + act, err); });
      return;
    }
    if ((t = e.target.closest("#goLiveBtn"))) { stop(e); goLive(); return; }
    if ((t = e.target.closest("[data-nx-live]"))) {
      stop(e);
      startCall({ room: t.dataset.nxLive, audience: false, video: true,
                  title: "🔴 " + (t.dataset.nxLiveTitle || "Live") });
      return;
    }
    if ((t = e.target.closest("#chatCall"))) { stop(e); callConvo(false); return; }
    if ((t = e.target.closest("#chatVideo"))) { stop(e); callConvo(true); return; }
    if ((t = e.target.closest("[data-nx-convo]"))) {
      stop(e); openConvo(t.dataset.nxConvo); return; }
    if ((t = e.target.closest("[data-nx-msg]"))) {
      stop(e);
      var targetId = t.dataset.nxMsg;
      if (window.NEXT_MESSAGE_GATE)
        window.NEXT_MESSAGE_GATE(targetId).then(function (ok) {
          if (ok) createConvo([targetId]); });
      else createConvo([targetId]);
      return; }
    if ((t = e.target.closest("#createGroupBtn"))) {
      stop(e);
      modalForm("Create community",
        field("name", "Group name", "required placeholder='e.g. Philly Builders'") +
        field("desc", "About", "placeholder='What is this group for?'") +
        "<label>Privacy</label><select name='privacy'><option>Public</option>" +
        "<option>Private</option></select>",
        "Create group", function (fd) {
          db.from("groups").insert({ name: fd.get("name"),
              slug: (fd.get("name") || "group").toLowerCase()
                .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
                .slice(0, 40) + "-" + Math.random().toString(36).slice(2, 7),
              description: fd.get("desc") || "",
              is_private: fd.get("privacy") === "Private",
              owner_id: me.id }).select("*").single()
            .then(function (r) { if (r.error) throw r.error;
              return db.from("group_members")
                .insert({ group_id: r.data.id, user_id: me.id })
                .then(function (r2) { if (r2.error) throw new Error(
                  "Group made but adding you failed: " + r2.error.message); }); })
            .then(function () { closeModal(); toast("Community created.");
              loadGroups(); })
            .catch(function (err) { fail("Creating group", err); });
        });
      return;
    }
    if ((t = e.target.closest("[data-nx-join]"))) {
      stop(e);
      var gid = t.dataset.nxJoin, joined = /Joined/.test(t.textContent);
      var q = joined
        ? db.from("group_members").delete().eq("group_id", gid).eq("user_id", me.id)
        : db.from("group_members").insert({ group_id: gid, user_id: me.id });
      t.disabled = true;
      q.then(function (r) { if (r.error) throw r.error;
          toast(joined ? "You left the group." : "Welcome to the group.");
          t.textContent = joined ? "Join group" : "Joined ✓ — tap to leave";
          t.disabled = false; loadGroups(); })
        .catch(function (err) { t.disabled = false;
          fail("Group membership", err); });
      return;
    }
    if ((t = e.target.closest("[data-nx-cat]"))) {
      stop(e); activeCat = t.dataset.nxCat; loadMarket(); return; }
    if ((t = e.target.closest("[data-nx-seller]"))) {
      stop(e);
      var l = listings.find(function (x) { return x.id === t.dataset.nxSeller; });
      var sellerId = l ? l.seller_id : t.dataset.nxSellerId;
      var title = l ? l.title : (t.dataset.nxSellerTitle || "your listing");
      if (sellerId && sellerId !== me.id)
        createConvo([sellerId], null,
          "Hi! Is “" + title + "” still available?");
      else if (!sellerId) toast("Seller info missing — open Marketplace and try there.");
      return;
    }
    if ((t = e.target.closest("[data-nx-sold]"))) {
      stop(e);
      db.from("listings").update({ status: "sold" }).eq("id", t.dataset.nxSold)
        .eq("seller_id", me.id).select("id")
        .then(function (r) { if (r.error) throw r.error;
          if (!r.data || !r.data.length) throw new Error("not your listing");
          toast("Marked sold."); loadMarket(); })
        .catch(function (err) { fail("Marking sold", err); });
      return;
    }
    if ((t = e.target.closest("[data-nx-rsvp]"))) {
      stop(e);
      var evId = t.dataset.nxEv, status = t.dataset.nxRsvp;
      var on = /✓/.test(t.textContent);
      var rq = on
        ? db.from("event_rsvps").delete().eq("event_id", evId).eq("user_id", me.id)
        : db.from("event_rsvps").upsert({ event_id: evId, user_id: me.id,
                                          status: status });
      rq.then(function (r) { if (r.error) throw r.error;
          toast(on ? "RSVP removed." : "RSVP saved."); loadEvents(); })
        .catch(function (err) { fail("RSVP", err); });
      return;
    }
    if ((t = e.target.closest("#markReadBtn"))) {
      stop(e);
      db.from("notifications").update({ read_at: new Date().toISOString() })
        .eq("user_id", me.id).is("read_at", null)
        .then(function (r) { if (r.error) throw r.error;
          toast("All caught up."); loadNotifs(); })
        .catch(function (err) { fail("Marking read", err); });
      return;
    }
    if ((t = e.target.closest("[data-nx-biz]"))) {
      stop(e);
      var p = bizPages.find(function (x) { return x.id === t.dataset.nxBiz; });
      if (!p) { toast("Business list is stale — reloading."); loadBiz(); return; }
      modalForm("Manage " + p.name,
        field("name", "Business name", "required value='" + escH(p.name) + "'") +
        field("about", "About", "value='" + escH(p.about || "") + "'"),
        "Save", function (fd) {
          db.from("business_pages").update({ name: fd.get("name"),
              about: fd.get("about") }).eq("id", p.id)
            .then(function (r) { if (r.error) throw r.error;
              closeModal(); toast("Page saved."); loadBiz(); })
            .catch(function (err) { fail("Saving page", err); });
        });
      return;
    }
    if ((t = e.target.closest("[data-nx-ad-toggle]"))) {
      stop(e);
      var ad = ads.find(function (x) { return x.id === t.dataset.nxAdToggle; });
      if (!ad) { toast("Ad list is stale — reloading."); loadBiz(); return; }
      db.from("ads").update({ active: !ad.active }).eq("id", ad.id)
        .then(function (r) { if (r.error) throw r.error; loadBiz(); })
        .catch(function (err) { fail("Updating ad", err); });
      return;
    }
    if ((t = e.target.closest("[data-story]"))) {
      var s = STORIES[+t.dataset.story];
      if (s && s.add) {
        stop(e);
        pickFile("image/*").then(function (f) {
          if (!f) { toast("No photo picked — tap + to add a story."); return; }
          toast("Posting story…");
          upload(f, "story").then(function (url) {
            return db.from("stories").insert({ author_id: me.id, image_url: url, expires_at: new Date(Date.now() + 86400000).toISOString() })
              .then(function (r) { if (r.error) throw r.error; });
          }).then(function () { toast("Story live for 24 hours."); loadStories(); })
            .catch(function (err) { fail("Posting story", err); });
        });
      }
      if (s && s.img) { // view real story (demo viewer crashes on own story)
        stop(e);
        var who = s.who === "me" ? { name: myName, initials: initials(myName), color: "c1" }
                                 : person(s.who);
        $("#storyMedia").innerHTML = "<img src='" + escH(s.img) + "' alt='Story'>";
        $("#storyAvatar").innerHTML = avatarHTML(who, "av-34");
        $("#storyName").textContent = who.name;
        $("#storyViewer").classList.add("open");
        var bar = $("#storyBar");
        bar.style.transition = "none"; bar.style.width = "0";
        requestAnimationFrame(function () {
          bar.style.transition = "width 5s linear"; bar.style.width = "100%"; });
        clearTimeout(window.__nxStoryT);
        window.__nxStoryT = setTimeout(closeStory, 5000);
      }
      return;
    }
    if ((t = e.target.closest("[data-ad-cta]"))) {
      stop(e); // demo rail ad -> replace with real ads / business view
      showView("business");
      return;
    }
    if ((t = e.target.closest("#aiCopy"))) {
      stop(e); copyText(aiLastText || "", "Copied."); return; }
    if ((t = e.target.closest("[data-nav]"))) {
      // let demo nav switch the view, then refresh that section for real
      var dest = t.dataset.nav;
      if (dest === "messages" && window.innerWidth < 760) {
        var cl2 = $("#convoList"), cw2 = $("#chatWrap");
        if (cl2) cl2.classList.remove("hide");
        if (cw2) cw2.classList.remove("open"); }
      setTimeout(function () { refresh(dest); }, 30);
    }
  }, true);

  document.addEventListener("submit", function (e) {
    if (!me) return;
    var f = e.target;
    if (f.id === "chatForm") {
      stop(e);
      var input = $("#chatInput"), text = input.value.trim();
      if (!text) return;
      input.value = ""; sendChat(text);
    } else if (f.id === "sellForm") {
      stop(e);
      if (f.dataset.pending) return;
      if (!$("#sellTitle").value.trim()) { toast("Give your listing a title."); return; }
      f.dataset.pending = "1";
      db.from("listings").insert({ seller_id: me.id,
          title: $("#sellTitle").value.trim(),
          description: "",
          price_cents: Math.round((parseFloat($("#sellPrice").value) || 0) * 100),
          currency: "USD", status: "active",
          category: $("#sellCat").value,
          location: $("#sellLoc").value.trim() })
        .then(function (r) { delete f.dataset.pending;
          if (r.error) throw r.error;
          f.reset(); f.classList.remove("open");
          toast("Your listing is live on Marketplace — real people can message you.");
          activeCat = "All"; loadMarket(); })
        .catch(function (err) { delete f.dataset.pending;
          fail("Publishing listing", err); });
    } else if (f.id === "adForm") {
      stop(e);
      var biz = $("#adBiz").value.trim(), body = $("#adText").value.trim();
      var budget = parseFloat($("#adBudget").value) || 0;
      var audience = $("#adAudience").value;
      db.from("ads").insert({ owner_id: me.id, biz_name: biz, body: body,
          audience: audience, daily_budget: budget })
        .then(function (r) { if (r.error) throw r.error;
          return db.from("posts").insert({ author_id: me.id, kind: "ad",
            biz_name: biz, body: body + " · " + audience })
            .then(function (r2) { if (r2.error) throw r2.error; }); })
        .then(function () {
          f.reset(); $("#adBudget").value = 10;
          toast("Ad live in the feed, labeled Sponsored. No charge — NEXT ads are free while we grow.");
          loadBiz(); showView("home");
        }).catch(function (err) { fail("Launching ad", err); });
    }
  }, true);

  var searchTimer2 = null;
  document.addEventListener("input", function (e) {
    if (!me || e.target.id !== "searchInput") return;
    e.stopPropagation();
    clearTimeout(searchTimer2);
    searchTimer2 = setTimeout(realSearch, 250);
  }, true);

  function refresh(dest) {
    if (!me) return;
    ({ messages: loadConvos, groups: loadGroups, marketplace: loadMarket,
       events: loadEvents, notifications: loadNotifs, business: loadBiz,
       watch: loadWatch, home: loadStories }[dest] || function () {})();
  }

  /* Feed enrichment: video posts play in feed, ads labelled Sponsored,
     Friends tab = mutual follows (adapter marks everyone "following"). */
  var postKinds = {};
  function loadPostKinds() {
    return db.from("posts").select("id,author_id,kind,video_url,biz_name")
      .in("kind", ["video", "ad"]).is("deleted_at", null).limit(100)
      .then(function (r) { if (r.error) return;
        r.data.forEach(function (p) { postKinds[p.id] = p; });
        enrichFeed(); });
  }
  function enrichFeed() {
    $$("#feed [data-post], #profileFeed [data-post]").forEach(function (card) {
      var info = postKinds[card.dataset.post];
      if (!info || card.dataset.nxEnriched) return;
      card.dataset.nxEnriched = "1";
      if (info.kind === "video" && info.video_url) {
        var v = document.createElement("video");
        v.controls = true; v.playsInline = true; v.preload = "metadata";
        v.src = info.video_url;
        v.style.cssText = "width:100%;border-radius:12px;background:#000;aspect-ratio:9/12;object-fit:cover";
        var counts = card.querySelector(".post-counts");
        card.insertBefore(v, counts);
      }
      if (info.kind === "ad") {
        var meta = card.querySelector(".post-head .meta");
        if (meta) meta.innerHTML += " · <span class='spon-pill'>Sponsored</span>" +
          (info.biz_name ? " " + escH(info.biz_name) : "");
        var act = card.querySelector("[data-act='share']");
        if (act) act.insertAdjacentHTML("afterend",
          "<button class='p-action' data-nx-ad-click='" + info.id +
          "' data-nx-ad-owner='" + escH(info.author_id || "") +
          "' data-nx-ad-biz='" + escH(info.biz_name || "") +
          "'><span>Visit</span></button>");
      }
    });
  }
  document.addEventListener("click", function (e) {
    if (!me) return;
    var t = e.target.closest("[data-nx-ad-click]");
    if (t) { stop(e);
      // Visit button sits on the sponsored POST; the click counter lives on
      // the AD row. Find the owner's active ad for this business first.
      db.from("ads").select("id").eq("owner_id", t.dataset.nxAdOwner)
        .eq("biz_name", t.dataset.nxAdBiz).eq("active", true)
        .order("created_at", { ascending: false }).limit(1)
        .then(function (r) {
          var adRow = r.data && r.data[0];
          if (!adRow) { toast("This ad is paused — the business sees no click."); return; }
          return db.rpc("increment_ad_click", { p_ad: adRow.id })
            .then(function (r2) {
              if (r2.error) fail("Counting ad click", r2.error);
              else toast("Thanks — the business sees your click."); });
        }).catch(function (e2) { fail("Counting ad click", e2); });
      return; }
    var mode = e.target.closest("[data-mode]");
    if (mode && (mode.dataset.mode === "friends" ||
                 mode.dataset.mode === "following")) {
      setTimeout(function () {
        Promise.all([
          db.from("follows").select("followee_id").eq("follower_id", me.id),
          db.from("follows").select("follower_id").eq("followee_id", me.id)
        ]).then(function (rs) {
          var following = {}, followers = {};
          (rs[0].data || []).forEach(function (x) { following[x.followee_id] = 1; });
          (rs[1].data || []).forEach(function (x) { followers[x.follower_id] = 1; });
          POSTS.forEach(function (p) {
            if (p.who === "me") return;
            p.rel = following[p.who] && followers[p.who] ? "friend"
                  : following[p.who] ? "following" : "page";
          });
          renderFeed(); enrichFeed();
        });
      }, 30);
    }
  }, true);

  /* ============================================================ BOOT */
  function boot(user) {
    if (booted && me && me.id === user.id) return;
    if (!window.NEXT || !window.NEXT.db) return;
    db = window.NEXT.db; me = user; booted = true;
    var prof = window.NEXT.profile && window.NEXT.profile();
    if (prof) myName = prof.display_name;
    injectGenerator(); renderConvoList();
    // kill fake demo content/badges NOW, before any load can fail and
    // leave demo buttons that only toast
    ["#groupGrid", "#shopGrid", "#eventGrid", "#notifList", "#bizList",
     "#videoGrid", "#liveStrip"].forEach(function (sel) {
      var el = $(sel);
      if (el) el.innerHTML = "<p style='padding:12px;color:#667'>Loading…</p>";
    });
    ["#msgBadge", "#msgBadgeM", "#notifBadge"].forEach(function (sel) {
      var el = $(sel);
      if (el) { el.textContent = "0"; el.classList.add("hide"); }
    });
    // honest rail: one invite card, extra demo cards removed (not duplicated)
    $$(".rail .ad-card, .rail .rail-card").forEach(function (c, i) {
      if (i === 0) return; // people you may know (real already)
      if (i > 1) { c.remove(); return; }
      c.innerHTML = "<h3>Grow NEXT</h3><p style='font-size:13.5px'>" +
        "NEXT is free for everybody. Invite your people — they sign up, " +
        "post, message and video-call face-to-face.</p>" +
        "<button class='btn btn-brand btn-sm' id='nxInviteBtn'>Copy invite link</button>";
      var ib = c.querySelector("#nxInviteBtn");
      if (ib) ib.onclick = function () {
        copyText(location.origin + location.pathname,
          "Invite link copied — send it to your people."); };
    });
    loadPeople().catch(function (e) { fail("Loading members", e); })
    .then(function () {
      var mine = people[me.id];
      if (mine) myName = mine.display_name;
      return Promise.allSettled([loadConvos(), loadGroups(), loadMarket(),
        loadEvents(), loadNotifs(), loadBiz(), loadWatch(), loadStories()]);
    }).then(function () {
      listenForRings();
      loadPostKinds();
      new MutationObserver(function () { enrichFeed(); })
        .observe($("#feed"), { childList: true });
      db.channel("next-live-posts")
        .on("postgres_changes", { event: "INSERT", schema: "public",
            table: "posts" }, function () { setTimeout(loadPostKinds, 600); })
        .subscribe();
      db.channel("next-live-inbox")
        .on("postgres_changes", { event: "INSERT", schema: "public",
            table: "messages" }, function () { loadConvos(); })
        .on("postgres_changes", { event: "INSERT", schema: "public",
            table: "notifications", filter: "user_id=eq." + me.id },
            function () { loadNotifs(); })
        .on("postgres_changes", { event: "*", schema: "public",
            table: "live_sessions" }, function () { loadWatch(); })
        .subscribe();
      var room = new URLSearchParams(location.search).get("call");
      if (room) {
        history.replaceState(null, "", location.pathname);
        startCall({ room: room, title: "NEXT call", video: true });
      }
      // profile edit button
      var head = $("#view-profile .profile-head");
      if (head && !$("#nxEditProfile")) {
        var b = document.createElement("button");
        b.id = "nxEditProfile"; b.className = "btn btn-ghost btn-sm";
        b.textContent = "Edit profile"; b.style.margin = "10px 6px 0 0";
        b.onclick = function () {
          var p = people[me.id] || {};
          modalForm("Edit profile",
            field("name", "Name", "required value='" + escH(myName) + "'") +
            field("bio", "Bio", "value='" + escH(p.bio || "") + "'") +
            field("loc", "Location", "value='" + escH(p.location || "") + "'"),
            "Save", function (fd) {
              db.from("profiles").update({ display_name: fd.get("name"),
                  bio: fd.get("bio"), location: fd.get("loc") })
                .eq("id", me.id)
                .then(function (r) { if (r.error) throw r.error;
                  closeModal(); toast("Profile saved — reload to see it everywhere."); })
                .catch(function (err) { fail("Saving profile", err); });
            });
        };
        head.appendChild(b);
      }
    }).catch(function (e) { console.error("[NEXT live boot]", e); });
  }
  document.addEventListener("next:session", function (e) { boot(e.detail.user); });
  // in case session fired before this script loaded
  var tries = 0;
  var iv = setInterval(function () {
    if (booted || ++tries > 40) { clearInterval(iv); return; }
    if (window.NEXT && window.NEXT.user && window.NEXT.user())
      boot(window.NEXT.user());
  }, 500);
})();
