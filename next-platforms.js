/* NEXT Platforms — original NEXT sections, NEXT branding only:
   NEXT Clips (vertical short video), NEXT Watch (long video + channels),
   NEXT Moments (stories + quick camera), NEXT Live (stream + live chat),
   NEXT Talk (community channels), NEXT Feed filters, playlists.
   Users post their OWN content. $0: Supabase tables from 004 + WebRTC live
   already in next-live.js. Degrades honestly until 004 is run. */
(function () {
  "use strict";

  /* ------------------------------------------------ pure logic (tested) */
  function isShortPost(p) {
    return String((p && (p.body || p.text)) || "").length <= 280 &&
      !(p && (p.image_url || p.img || p.video_url));
  }
  function feedFilter(posts, filter) {
    if (filter === "photos") return posts.filter(function (p) {
      return p.image_url || p.img; });
    if (filter === "clips") return posts.filter(function (p) {
      return p.video_url || p.kind === "video"; });
    if (filter === "short") return posts.filter(isShortPost);
    return posts.slice();
  }
  function upNext(current, videos, interests) {
    var words = String((current && (current.title || current.body)) || "")
      .toLowerCase().split(/\W+/).filter(function (w) { return w.length > 3; });
    return videos.filter(function (v) { return v.id !== (current && current.id); })
      .map(function (v) {
        var text = String((v.title || "") + " " + (v.body || "")).toLowerCase();
        var score = words.filter(function (w) {
          return text.indexOf(w) !== -1; }).length * 2;
        (interests || []).forEach(function (i) {
          if (text.indexOf(String(i).toLowerCase()) !== -1) score += 3; });
        if (current && v.author_id === current.author_id) score += 2;
        score += Math.min(3, (v.like_count || 0) / 10);
        return { v: v, score: score };
      }).sort(function (a, b) { return b.score - a.score; })
      .map(function (x) { return x.v; });
  }
  /* Every real profile IS a channel — including members with 0 videos.
     (Old code derived channels from video authors only, so an empty
     Watch showed no channels at all.) counts: array of videos or an
     author_id -> count map. Own channel first, then most videos. */
  function buildChannels(profileList, counts, meId) {
    var byAuthor = {};
    if (Array.isArray(counts)) counts.forEach(function (v) {
      if (v && v.author_id) byAuthor[v.author_id] =
        (byAuthor[v.author_id] || 0) + 1; });
    else if (counts) byAuthor = counts;
    var seen = {}, out = [];
    (profileList || []).forEach(function (p) {
      if (!p || !p.id || seen[p.id]) return;
      seen[p.id] = 1;
      out.push({ id: p.id,
        name: p.display_name || "NEXT member",
        username: p.username || null, avatar_url: p.avatar_url || null,
        bio: p.bio || "", account_type: p.account_type || "personal",
        videoCount: byAuthor[p.id] || 0, mine: p.id === meId });
    });
    return out.sort(function (a, b) {
      if (a.mine !== b.mine) return a.mine ? -1 : 1;
      if (b.videoCount !== a.videoCount) return b.videoCount - a.videoCount;
      return String(a.name).localeCompare(String(b.name));
    });
  }
  var LOGIC = { isShortPost: isShortPost, feedFilter: feedFilter,
    upNext: upNext, buildChannels: buildChannels };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = LOGIC; return;
  }
  window.NEXT_PLATFORMS_LOGIC = LOGIC;
  if (typeof document === "undefined") return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;"); };
  var db = null, me = null, booted = false, db003 = true;
  var videos = [], profiles = {}, following = {}, liked = {}, saved = {};
  var videoCounts = {};
  document.addEventListener("next-follow", function (e) {
    if (!e.detail) return;
    if (e.detail.on) following[e.detail.id] = 1;
    else delete following[e.detail.id]; });
  var liveChatChannel = null, talkChannelId = null, talkSub = null;

  function is003Error(e) {
    return /relation|does not exist|schema cache|column/i
      .test((e && e.message) || "");
  }
  function fail(what, e) {
    console.error("[NEXT platforms]", what, e);
    if (is003Error(e)) { db003 = false;
      toast(what + " needs database update 004 — the rest of NEXT still works.");
    } else toast(what + " failed: " + ((e && e.message) || "try again"));
  }
  function nameOf(id) {
    var p = profiles[id];
    return p ? p.display_name : "NEXT member";
  }
  function copyText(text, ok) {
    if (navigator.share) navigator.share({ title: "NEXT", text: text })
      .catch(function () {});
    else if (navigator.clipboard)
      navigator.clipboard.writeText(text).then(function () { toast(ok); },
        function () { toast("Copy blocked by the browser."); });
    else toast("Sharing not available in this browser.");
  }
  function uploadBlob(blob, folder, ext) {
    ext = String(ext || "bin").toLowerCase().replace(/[^a-z0-9]/g, "")
      .slice(0, 5) || "bin";
    var path = me.id + "/" + folder + "-" + Date.now() + "." + ext;
    return db.storage.from("next-media").upload(path, blob,
      { contentType: blob.type || "application/octet-stream" })
      .then(function (r) { if (r.error) throw r.error;
        return db.storage.from("next-media").getPublicUrl(path).data.publicUrl; });
  }
  function pickFile(accept, capture) {
    return new Promise(function (res) {
      var i = document.createElement("input");
      i.type = "file"; i.accept = accept;
      if (capture) i.setAttribute("capture", capture);
      // In-DOM (not display:none): Android Chrome can silently ignore
      // click() on a detached file input. Cancel resolves null, never hangs.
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

  var css = document.createElement("style");
  css.textContent =
    ".nxp-tabs{display:flex;gap:8px;margin:12px;flex-wrap:wrap}" +
    ".nxp-tab{border:1px solid var(--line,#ccd);background:var(--card2,#f4f6fa);" +
    "color:inherit;border-radius:99px;padding:10px 18px;font-weight:700;cursor:pointer}" +
    ".nxp-tab.on{background:#1463ff;color:#fff;border-color:#1463ff}" +
    ".nxp-clips{height:72vh;overflow-y:auto;scroll-snap-type:y mandatory;" +
    "border-radius:18px;margin:0 12px;background:#000}" +
    ".nxp-clip{position:relative;height:72vh;scroll-snap-align:start}" +
    ".nxp-clip video{width:100%;height:100%;object-fit:cover}" +
    ".nxp-clip .cap{position:absolute;left:14px;right:84px;bottom:16px;color:#fff;" +
    "text-shadow:0 1px 6px #000}.nxp-clip .acts{position:absolute;right:10px;" +
    "bottom:16px;display:flex;flex-direction:column;gap:10px}" +
    ".nxp-clip .acts button{border:0;border-radius:99px;width:52px;height:52px;" +
    "font-size:20px;background:rgba(255,255,255,.9);cursor:pointer}" +
    ".nxp-modal{position:fixed;inset:0;z-index:150;background:rgba(8,12,24,.8);" +
    "display:none;align-items:flex-start;justify-content:center;padding:14px;overflow:auto}" +
    ".nxp-modal.open{display:flex}.nxp-box{background:var(--card,#fff);" +
    "color:var(--ink,#111);border-radius:18px;max-width:760px;width:100%;padding:18px}" +
    ".nxp-box video{width:100%;border-radius:14px;background:#000}" +
    ".nxp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}" +
    ".nxp-note{font-size:12.5px;opacity:.75;margin:6px 0}" +
    ".nxp-chat{max-height:300px;overflow:auto;border:1px solid var(--line,#ccd);" +
    "border-radius:12px;padding:10px;margin:10px 0}.nxp-chat p{margin:4px 0}" +
    ".nxp-input{width:100%;padding:10px;border:1px solid var(--line,#ccd);" +
    "border-radius:10px;box-sizing:border-box;background:var(--card2,#f4f6fa);color:inherit}" +
    ".nxp-hub{margin:0 0 14px}.nxp-hub h2{margin:2px 2px 4px;font-size:20px}" +
    ".nxp-hub .sub{margin:0 2px 10px;opacity:.8;font-size:14px}" +
    ".nxp-hub-grid{display:grid;grid-template-columns:1fr;gap:10px}" +
    "@media(min-width:700px){.nxp-hub-grid{grid-template-columns:repeat(3,1fr)}}" +
    ".nxp-hub-card{border:0;border-radius:18px;padding:16px;color:#fff;text-align:left}" +
    ".nxp-hub-card h3{margin:0 0 4px;font-size:19px}.nxp-hub-card p{margin:0 0 12px;font-size:14px;opacity:.95}" +
    ".nxp-hub-card .nxp-row{margin-top:0}.nxp-hub-card button{border:0;border-radius:99px;" +
    "padding:11px 16px;font-weight:800;cursor:pointer;background:#fff;color:#111;font-size:15px}" +
    ".nxp-hub-card button.ghost{background:rgba(255,255,255,.25);color:#fff}" +
    ".nxp-clips-card{background:linear-gradient(135deg,#7c3aed,#db2777)}" +
    ".nxp-moments-card{background:linear-gradient(135deg,#f59e0b,#ef4444)}" +
    ".nxp-watch-card{background:linear-gradient(135deg,#1463ff,#0891b2)}";
  document.head.appendChild(css);

  var modal = document.createElement("div");
  modal.className = "nxp-modal"; modal.id = "nxpModal";
  modal.innerHTML = "<div class='nxp-box' role='dialog'></div>";
  document.body.appendChild(modal);
  modal.addEventListener("click", function (e) {
    if (e.target === modal) closeModal(); });
  function openModal(html) {
    modal.firstElementChild.innerHTML = html;
    modal.classList.add("open");
  }
  function closeModal() {
    modal.classList.remove("open");
    modal.firstElementChild.innerHTML = "";
  }

  /* ------------------------------------------------ data */
  function ensureOwnProfile() {
    if (!me || profiles[me.id]) return;
    var p = (window.NEXT && window.NEXT.profile && window.NEXT.profile()) || {};
    profiles[me.id] = { id: me.id,
      display_name: p.display_name ||
        (me.user_metadata && me.user_metadata.display_name) || "You",
      username: p.username || null, avatar_url: p.avatar_url || null,
      bio: p.bio || "", account_type: p.account_type || "personal",
      interests: p.interests || [] };
  }
  function loadVideos() {
    return Promise.all([
      db.from("posts").select(
        "id,author_id,body,title,sound,kind,video_url,image_url,created_at")
        .eq("kind", "video").not("video_url", "is", null)
        .is("deleted_at", null)
        .order("created_at", { ascending: false }).limit(60),
      db.from("profiles").select(
        "id,display_name,username,avatar_url,bio,account_type,interests")
        .limit(200),
      db.from("follows").select("followee_id").eq("follower_id", me.id),
      db.from("post_likes").select("post_id").eq("user_id", me.id),
      db.from("post_saves").select("post_id").eq("user_id", me.id),
      // Real per-channel video counts (not just the latest 60 above).
      db.from("posts").select("author_id")
        .eq("kind", "video").not("video_url", "is", null)
        .is("deleted_at", null).limit(1000)
    ]).then(function (rs) {
      profiles = {}; following = {}; liked = {}; saved = {};
      videoCounts = {};
      ((rs[5] && rs[5].data) || []).forEach(function (x) {
        videoCounts[x.author_id] = (videoCounts[x.author_id] || 0) + 1; });
      var profs = Promise.resolve(rs[1].data || []);
      if (rs[1].error) // retry with the minimal profile columns
        profs = db.from("profiles")
          .select("id,display_name,username").limit(200)
          .then(function (r) { return r.data || []; });
      return profs.then(function (list) {
        list.forEach(function (p) { profiles[p.id] = p; });
        ensureOwnProfile();
        if (rs[0].error && is003Error(rs[0].error)) {
          db003 = false;
          return db.from("posts").select(
            "id,author_id,body,kind,video_url,image_url,created_at")
            .eq("kind", "video").not("video_url", "is", null)
            .is("deleted_at", null)
            .order("created_at", { ascending: false }).limit(60)
            .then(function (r) { videos = r.data || []; });
        }
        videos = rs[0].data || [];
        (rs[2].data || []).forEach(function (x) { following[x.followee_id] = 1; });
        (rs[3].data || []).forEach(function (x) { liked[x.post_id] = 1; });
        (rs[4].data || []).forEach(function (x) { saved[x.post_id] = 1; });
      });
    }).catch(function (e) { ensureOwnProfile(); fail("Loading videos", e); });
  }

  /* ------------------------------------------------ home hub (visibility)
     Jared could not find Clips/Moments/Watch: they hid inside the Watch
     tab / a small stories label. Big cards at the top of Home, wired to
     the existing flows below — no duplicate handlers. */
  function goWatch(tab) {
    injectWatchTabs();
    var nav = $("[data-nav='watch']");
    if (nav) nav.click();
    else if (typeof showView === "function") showView("watch");
    showTab(tab);
    window.scrollTo({ top: 0 });
  }
  function addMoment() {
    pickFile("image/*").then(function (f) {
      if (!f) { toast("No photo picked — tap Add Moment to try again."); return; }
      toast("Posting your Moment…");
      uploadBlob(f, "snap", (f.name.split(".").pop() || "jpg").toLowerCase())
        .then(function (url) {
          return db.from("stories").insert(
            { author_id: me.id, image_url: url });
        }).then(function (r) {
          if (r.error) throw r.error;
          toast("Moment live for 24 hours — see it in NEXT Moments below.");
          var home = $("[data-nav='home']");
          if (home) home.click(); // next-live refreshes stories on Home
        }).catch(function (e) { fail("Posting Moment", e); });
    });
  }
  function injectHomeHub() {
    var home = $("#view-home");
    if (!home || $("#nxpHomeHub")) return;
    var hub = document.createElement("div");
    hub.className = "nxp-hub"; hub.id = "nxpHomeHub";
    hub.innerHTML =
      "<h2>Everything on NEXT</h2>" +
      "<p class='sub'>Short videos, photos & stories, long videos — " +
      "all right here in one app.</p>" +
      "<div class='nxp-hub-grid'>" +
      "<div class='nxp-hub-card nxp-clips-card'><h3>🎬 Clips — short videos</h3>" +
      "<p>Watch and make quick vertical videos.</p><div class='nxp-row'>" +
      "<button data-nxp-home='clips'>▶ Watch Clips</button>" +
      "<button class='ghost' data-nxp-home='record-clip'>⏺ Make a Clip</button>" +
      "<button class='ghost' data-nxp-home='upload-clip'>＋ Upload</button>" +
      "</div></div>" +
      "<div class='nxp-hub-card nxp-moments-card'><h3>📷 Moments — photos & stories</h3>" +
      "<p>Share photos and 24-hour stories.</p><div class='nxp-row'>" +
      "<button data-nxp-home='moments'>✨ Open Moments</button>" +
      "<button class='ghost' data-nxp-home='add-moment'>＋ Add Moment</button>" +
      "<button class='ghost' data-nxp-home='post-photo'>Post Photo</button>" +
      "</div></div>" +
      "<div class='nxp-hub-card nxp-watch-card'><h3>▶️ Watch — long videos</h3>" +
      "<p>Longer videos, channels and playlists.</p><div class='nxp-row'>" +
      "<button data-nxp-home='watch'>▶ Open Watch</button>" +
      "<button class='ghost' data-nxp-home='upload-long'>＋ Upload Video</button>" +
      "</div></div></div>";
    home.insertBefore(hub, home.firstChild);
  }

  /* ------------------------------------------------ NEXT Clips / Watch / Live tabs */
  function injectWatchTabs() {
    var view = $("#view-watch"); if (!view || $("#nxpTabs")) return;
    var tabs = document.createElement("div");
    tabs.className = "nxp-tabs"; tabs.id = "nxpTabs";
    tabs.innerHTML =
      "<button class='nxp-tab on' data-nxp-tab='clips'>🎬 NEXT Clips</button>" +
      "<button class='nxp-tab' data-nxp-tab='watch'>▶️ NEXT Watch</button>" +
      "<button class='nxp-tab' data-nxp-tab='live'>🔴 NEXT Live</button>" +
      "<button class='nxp-tab' data-nxp-tab='upload-clip'>＋ Clip</button>" +
      "<button class='nxp-tab' data-nxp-tab='upload-long'>＋ Long video</button>" +
      "<button class='nxp-tab' data-nxp-tab='record'>⏺ Record</button>";
    view.insertBefore(tabs, view.children[1] || null);
    var panel = document.createElement("div");
    panel.id = "nxpPanel"; view.insertBefore(panel, tabs.nextSibling);
    showTab("clips");
  }
  function showTab(tab) {
    $$("#nxpTabs .nxp-tab").forEach(function (b) {
      b.classList.toggle("on", b.dataset.nxpTab === tab); });
    if (tab === "clips") renderClips();
    else if (tab === "watch") renderWatchList();
    else if (tab === "live") renderLive();
  }
  function clipHTML(v) {
    return "<div class='nxp-clip' data-clip='" + v.id + "'>" +
      "<video src='" + esc(v.video_url) + "' loop muted playsinline " +
      "preload='metadata'></video>" +
      "<div class='cap'><b>" + esc(nameOf(v.author_id)) + "</b><div>" +
      esc(v.title || v.body || "") + "</div>" +
      (v.sound ? "<div>🎵 " + esc(v.sound) + "</div>" : "") + "</div>" +
      "<div class='acts'>" +
      "<button data-nxp-like='" + v.id + "' aria-label='Like'>" +
      (liked[v.id] ? "❤️" : "🤍") + "</button>" +
      "<button data-nxp-comments='" + v.id + "' aria-label='Comments'>💬</button>" +
      "<button data-nxp-share='" + v.id + "' aria-label='Share'>↗️</button>" +
      "<button data-nxp-save='" + v.id + "' aria-label='Save'>" +
      (saved[v.id] ? "🔖" : "🏷️") + "</button>" +
      (v.author_id === me.id ? "" :
        "<button data-real-follow='" + v.author_id + "' aria-label='Follow creator'>" +
        (following[v.author_id] ? "✓" : "＋") + "</button>") +
      "<button data-nxp-sound aria-label='Sound on or off'>🔇</button>" +
      "</div></div>";
  }
  function renderClips() {
    var panel = $("#nxpPanel"); if (!panel) return;
    loadVideos().then(function () {
      panel.innerHTML = videos.length
        ? "<div class='nxp-clips' id='nxpClips'>" +
          videos.map(clipHTML).join("") + "</div>" +
          "<p class='nxp-note' style='margin:8px 12px'>Swipe or scroll. " +
          "Tap 🔇 for sound. Clips are posted by NEXT members.</p>"
        : "<div class='card' style='margin:12px;padding:16px'><b>No clips yet</b>" +
          "<p class='nxp-note'>Post the first NEXT Clip — ＋ Clip up top, " +
          "or Record with your camera.</p></div>";
      var box = $("#nxpClips");
      if (box && "IntersectionObserver" in window) {
        var io = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            var vid = en.target.querySelector("video");
            if (!vid) return;
            if (en.isIntersecting) vid.play().catch(function () {});
            else vid.pause();
          });
        }, { root: box, threshold: 0.6 });
        $$(".nxp-clip", box).forEach(function (c) { io.observe(c); });
      }
    });
  }
  function channelAvatar(c) {
    if (c.avatar_url)
      return "<img src='" + esc(c.avatar_url) + "' alt='' " +
        "style='width:44px;height:44px;border-radius:50%;object-fit:cover'>";
    return "<span style='width:44px;height:44px;border-radius:50%;" +
      "background:#1463ff;color:#fff;display:inline-flex;align-items:center;" +
      "justify-content:center;font-weight:800;font-size:18px'>" +
      esc(String(c.name || "?").trim().charAt(0).toUpperCase() || "?") +
      "</span>";
  }
  function watchActionsHTML(ownCount, isCreator) {
    return "<div class='nxp-row'>" +
      "<button class='btn btn-brand btn-sm' " +
      "data-nxp-watch-action='create-channel'>" +
      (isCreator ? "✏️ Edit your channel" : "＋ Create your channel") +
      "</button>" +
      "<button class='btn btn-ghost btn-sm' " +
      "data-nxp-watch-action='upload-first'>⬆️ " +
      (ownCount ? "Upload video" : "Upload first video") + "</button>" +
      "<button class='btn btn-ghost btn-sm' " +
      "data-nxp-watch-action='go-live'>🔴 Go Live</button></div>";
  }
  function createChannel() {
    ensureOwnProfile();
    var mine = profiles[me.id] || {};
    var name = prompt("Channel name (shows on your profile too):",
      mine.display_name && mine.display_name !== "You"
        ? mine.display_name : "");
    if (name === null) return;
    name = name.trim().slice(0, 60);
    if (!name) { toast("Give your channel a name first."); return; }
    var about = prompt("About your channel (what do you post?):",
      mine.bio || "");
    if (about === null) return;
    toast("Creating your channel…");
    db.from("profiles").upsert({ id: me.id, display_name: name,
      bio: about.trim().slice(0, 300), account_type: "creator" })
      .then(function (r) {
        if (r.error) throw r.error;
        profiles[me.id] = Object.assign({}, mine,
          { display_name: name, bio: about.trim(),
            account_type: "creator" });
        toast("Your NEXT channel is live — upload a video or go live.");
        renderWatchList();
      }).catch(function (e) { fail("Creating channel", e); });
  }
  function channelPage(id) {
    var c = buildChannels(Object.values(profiles), videoCounts, me.id)
      .find(function (x) { return x.id === id; });
    if (!c) { toast("That channel could not be loaded."); return; }
    var mine = videos.filter(function (v) { return v.author_id === id; });
    openModal(
      "<div class='nxp-row' style='margin-top:0'>" + channelAvatar(c) +
      "<div><h3 style='margin:0'>" + esc(c.name) + "</h3>" +
      "<p class='nxp-note' style='margin:2px 0'>" +
      (c.username ? "@" + esc(c.username) + " · " : "") +
      (c.videoCount ? c.videoCount + " video(s)" : "No videos yet") +
      "</p></div></div>" +
      (c.bio ? "<p>" + esc(c.bio) + "</p>" : "") +
      (c.mine ? watchActionsHTML(c.videoCount,
          c.account_type === "creator")
        : "<div class='nxp-row'>" +
          "<button class='btn btn-brand btn-sm' data-real-follow='" + c.id +
          "'>" + (following[c.id] ? "Subscribed ✓" : "Subscribe") + "</button>" +
          "<button class='btn btn-ghost btn-sm' data-nxc-support='" + c.id +
          "' data-nxc-name='" + esc(c.name) + "'>Support</button>" +
          "<button class='btn btn-ghost btn-sm' data-nx-msg='" + c.id +
          "'>Message channel</button></div>") +
      "<h4>Videos</h4>" +
      (mine.length ? mine.map(function (v) {
        return "<div class='person-row'><div class='who'><b>" +
          esc(v.title || v.body || "Untitled") + "</b><span>" +
          new Date(v.created_at).toLocaleDateString() + "</span></div>" +
          "<button class='btn btn-ghost btn-sm' data-nxp-watch='" + v.id +
          "'>Watch</button></div>"; }).join("")
        : "<p class='nxp-note'>" + (c.mine
            ? "No videos yet — upload your first video or go live above."
            : "No videos yet. Subscribe and you will see their first one.") +
          "</p>") +
      "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
      "data-nxp-close>Close</button></div>");
  }
  function renderWatchList() {
    var panel = $("#nxpPanel"); if (!panel) return;
    panel.innerHTML = "<div class='card' style='margin:12px;padding:16px'>" +
      "<b>Loading channels…</b></div>";
    loadVideos().then(function () {
      var channels = buildChannels(Object.values(profiles),
        videoCounts, me.id);
      var own = channels.find(function (c) { return c.mine; }) ||
        { videoCount: 0, account_type: "personal" };
      panel.innerHTML =
        "<div class='card' style='margin:12px;padding:16px'>" +
        "<h3 style='margin-top:0'>▶️ NEXT Watch</h3>" +
        "<p class='nxp-note'>Every NEXT member has a channel — yours is " +
        "ready from your profile, even before your first video.</p>" +
        watchActionsHTML(own.videoCount, own.account_type === "creator") +
        "</div>" +
        "<div class='card' style='margin:12px;padding:16px'><h3>Channels</h3>" +
        (channels.length ? channels.map(function (c) {
          return "<div class='person-row'>" + channelAvatar(c) +
            "<button class='who' data-nxp-channel-page='" + c.id + "' " +
            "style='background:none;border:0;text-align:left;cursor:pointer;" +
            "color:inherit;padding:0'><b>" + esc(c.name) + "</b><span>" +
            (c.username ? "@" + esc(c.username) + " · " : "") +
            (c.videoCount ? c.videoCount + " video(s)"
                          : "No videos yet") + "</span></button>" +
            (c.mine ? "<span class='nxp-note'>Your channel</span>"
              : "<button class='btn btn-brand btn-sm' data-real-follow='" +
                c.id + "'>" +
                (following[c.id] ? "Subscribed ✓" : "Subscribe") + "</button>" +
                "<button class='btn btn-ghost btn-sm' data-nxc-support='" +
                c.id + "' data-nxc-name='" + esc(c.name) +
                "'>Support</button>") +
            "</div>";
        }).join("")
        : "<p class='nxp-note'>No member profiles could be loaded — " +
          "your channel buttons above still work.</p>") +
        "</div>" +
        "<h3 style='margin:14px 12px 0'>Videos</h3>" +
        (videos.length ? videos.map(function (v) {
          return "<div class='card' style='margin:12px;padding:12px'>" +
            "<video src='" + esc(v.video_url) + "' preload='metadata' " +
            "style='width:100%;border-radius:12px;background:#000;aspect-ratio:16/9;object-fit:cover'></video>" +
            "<h3 style='margin:10px 0 2px'>" + esc(v.title || v.body || "Untitled") +
            "</h3><p class='nxp-note'>" + esc(nameOf(v.author_id)) + " · " +
            new Date(v.created_at).toLocaleDateString() + "</p>" +
            "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
            "data-nxp-watch='" + v.id + "'>Watch</button>" +
            "<button class='btn btn-ghost btn-sm' data-nxp-save-playlist='" +
            v.id + "'>Save to playlist</button></div></div>";
        }).join("")
        : "<div class='card' style='margin:12px;padding:16px'>" +
          "<b>No videos yet — be the first on NEXT Watch</b>" +
          "<p class='nxp-note'>Channels above are real members. " +
          "Post the first video, or go live face-to-face.</p>" +
          watchActionsHTML(own.videoCount,
            own.account_type === "creator") + "</div>") +
        "<div class='card' style='margin:12px;padding:16px'><h3>Your playlists</h3>" +
        "<div id='nxpPlaylists'>Loading…</div></div>";
      loadPlaylists();
    });
  }
  function watchPage(v) {
    var next = upNext(v, videos,
      (profiles[me.id] && profiles[me.id].interests) || []).slice(0, 5);
    openModal(
      "<video src='" + esc(v.video_url) + "' controls autoplay playsinline></video>" +
      "<h3 style='margin:12px 0 2px'>" + esc(v.title || v.body || "Untitled") + "</h3>" +
      "<p class='nxp-note'>" + esc(nameOf(v.author_id)) + " · " +
      new Date(v.created_at).toLocaleString() + "</p>" +
      "<p>" + esc(v.body || "") + "</p>" +
      (v.sound ? "<p class='nxp-note'>🎵 " + esc(v.sound) + "</p>" : "") +
      "<div class='nxp-row'>" +
      "<button class='btn btn-ghost btn-sm' data-nxp-like='" + v.id + "'>" +
      (liked[v.id] ? "❤️ Liked" : "🤍 Like") + "</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxp-save='" + v.id + "'>" +
      (saved[v.id] ? "🔖 Saved" : "Save") + "</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxp-share='" + v.id +
      "'>Share</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxp-save-playlist='" + v.id +
      "'>Playlist</button>" +
      (v.author_id === me.id ? "" :
        "<button class='btn btn-brand btn-sm' data-real-follow='" +
        v.author_id + "'>" +
        (following[v.author_id] ? "Subscribed ✓" : "Subscribe") + "</button>" +
        "<button class='btn btn-ghost btn-sm' data-nx-msg='" + v.author_id +
        "'>Message channel</button>") +
      "<button class='btn btn-ghost btn-sm' data-nxp-close>Close</button></div>" +
      "<h4>Comments</h4><div id='nxpComments'>Loading…</div>" +
      "<form id='nxpCommentForm' data-post='" + v.id + "'>" +
      "<input class='nxp-input' name='body' required maxlength='1000' " +
      "placeholder='Add a comment…'><div class='nxp-row'>" +
      "<button class='btn btn-brand btn-sm' type='submit'>Comment</button></div></form>" +
      (next.length ? "<h4>Up next</h4>" + next.map(function (n) {
        return "<div class='person-row'><div class='who'><b>" +
          esc(n.title || n.body || "Untitled") + "</b><span>" +
          esc(nameOf(n.author_id)) + "</span></div>" +
          "<button class='btn btn-ghost btn-sm' data-nxp-watch='" + n.id +
          "'>Watch</button></div>"; }).join("") : ""));
    loadComments(v.id, $("#nxpComments"));
    $("#nxpCommentForm").onsubmit = function (e) {
      e.preventDefault();
      var body = new FormData(e.target).get("body").trim();
      if (!body) return;
      db.from("comments").insert({ post_id: v.id, author_id: me.id,
        body: body.slice(0, 1000) }).then(function (r) {
          if (r.error) fail("Commenting", r.error);
          else { e.target.reset(); loadComments(v.id, $("#nxpComments")); }
        });
    };
  }
  function loadComments(postId, el) {
    if (!el) return;
    db.from("comments")
      .select("id,author_id,body,created_at")
      .eq("post_id", postId).is("deleted_at", null)
      .order("created_at", { ascending: true }).limit(100)
      .then(function (r) {
        if (r.error) { el.innerHTML = "<p class='nxp-note'>Comments failed to load.</p>"; return; }
        el.innerHTML = (r.data || []).length ? r.data.map(function (c) {
          return "<p><b>" + esc(nameOf(c.author_id)) +
            "</b> " + esc(c.body) + "</p>";
        }).join("") : "<p class='nxp-note'>No comments yet — first one is yours.</p>";
      });
  }

  /* ------------------------------------------------ playlists */
  function loadPlaylists() {
    var el = $("#nxpPlaylists"); if (!el) return;
    db.from("playlists").select("*,playlist_items(post_id)")
      .eq("owner_id", me.id).order("created_at", { ascending: false })
      .then(function (r) {
        if (r.error) { el.innerHTML =
          "<p class='nxp-note'>Playlists need database update 004.</p>"; return; }
        el.innerHTML = (r.data || []).length ? r.data.map(function (p) {
          return "<div class='person-row'><div class='who'><b>" + esc(p.name) +
            "</b><span>" + (p.playlist_items || []).length + " video(s)</span></div>" +
            "<button class='btn btn-ghost btn-sm' data-nxp-open-playlist='" +
            p.id + "'>Open</button>" +
            "<button class='btn btn-ghost btn-sm' data-nxp-del-playlist='" +
            p.id + "'>Delete</button></div>";
        }).join("") : "<p class='nxp-note'>No playlists yet. Save any video to start one.</p>";
      });
  }
  function saveToPlaylist(postId) {
    db.from("playlists").select("*").eq("owner_id", me.id)
      .then(function (r) {
        if (r.error) { fail("Playlists", r.error); return; }
        var lists = r.data || [];
        var choice = prompt("Save to playlist — type a number, or a new name:\n" +
          lists.map(function (p, i) { return (i + 1) + ". " + p.name; }).join("\n"),
          lists.length ? "1" : "Watch later");
        if (!choice) return;
        var idx = parseInt(choice, 10) - 1;
        var getList = lists[idx]
          ? Promise.resolve(lists[idx])
          : db.from("playlists").insert({ owner_id: me.id,
              name: choice.slice(0, 80) }).select("*").single()
            .then(function (r2) { if (r2.error) throw r2.error; return r2.data; });
        getList.then(function (list) {
          return db.from("playlist_items").upsert(
            { playlist_id: list.id, post_id: postId });
        }).then(function (r3) {
          if (r3 && r3.error) throw r3.error;
          toast("Saved to playlist."); loadPlaylists();
        }).catch(function (e) { fail("Saving to playlist", e); });
      });
  }

  /* ------------------------------------------------ NEXT Live + live chat */
  function renderLive() {
    var panel = $("#nxpPanel"); if (!panel) return;
    panel.innerHTML = "<div class='card' style='margin:12px;padding:16px'>" +
      "<h3>🔴 NEXT Live</h3><p class='nxp-note'>Go live face-to-face with " +
      "whoever joins. Live chat runs beside the stream.</p>" +
      "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
      "id='nxpGoLive'>Go live</button></div><div id='nxpLiveList'>Loading…</div>" +
      "<h4>Live chat</h4><div class='nxp-chat' id='nxpLiveChat'>" +
      "<p class='nxp-note'>Pick a live above to join its chat.</p></div>" +
      "<form id='nxpLiveChatForm'><input class='nxp-input' name='body' " +
      "maxlength='300' placeholder='Say something in live chat…' required>" +
      "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
      "type='submit'>Send</button></div></form></div>";
    var go = $("#nxpGoLive");
    if (go) go.onclick = function () {
      var orig = $("#goLiveBtn"); if (orig) orig.click();
      else toast("Go Live button is at the top of Watch.");
    };
    db.from("live_sessions").select("*").is("ended_at", null)
      .order("started_at", { ascending: false }).limit(20)
      .then(function (r) {
        var el = $("#nxpLiveList"); if (!el) return;
        if (r.error) { el.innerHTML = "<p class='nxp-note'>Live list failed to load.</p>"; return; }
        var lives = (r.data || []).filter(function (l) {
          return Date.now() - new Date(l.started_at) < 6 * 3600e3; });
        el.innerHTML = lives.length ? lives.map(function (l) {
          return "<div class='person-row'><div class='who'><b>🔴 " +
            esc(l.title) + "</b><span>" + esc(nameOf(l.host_id)) + "</span></div>" +
            "<button class='btn btn-brand btn-sm' data-nx-live='" + esc(l.room) +
            "' data-nx-live-title='" + esc(l.title) + "'>Join stream</button>" +
            "<button class='btn btn-ghost btn-sm' data-nxp-livechat='" +
            esc(l.room) + "'>Chat</button></div>";
        }).join("") : "<p class='nxp-note'>Nobody live right now. Be first.</p>";
      });
    $("#nxpLiveChatForm").onsubmit = function (e) {
      e.preventDefault();
      var body = new FormData(e.target).get("body").trim();
      if (!body) return;
      if (!liveChatChannel) { toast("Pick a live first, then chat."); return; }
      liveChatChannel.send({ type: "broadcast", event: "chat",
        payload: { name: nameOf(me.id), body: body.slice(0, 300) } });
      appendLiveChat(nameOf(me.id), body);
      e.target.reset();
    };
  }
  function appendLiveChat(name, body) {
    var el = $("#nxpLiveChat"); if (!el) return;
    var p = document.createElement("p");
    p.innerHTML = "<b></b> <span></span>";
    p.querySelector("b").textContent = name;
    p.querySelector("span").textContent = body;
    el.appendChild(p); el.scrollTop = el.scrollHeight;
  }
  function joinLiveChat(room) {
    if (liveChatChannel) db.removeChannel(liveChatChannel);
    liveChatChannel = db.channel("next-live-chat-" + room);
    liveChatChannel.on("broadcast", { event: "chat" }, function (msg) {
      appendLiveChat(msg.payload.name, msg.payload.body);
    }).subscribe(function (status) {
      if (status === "SUBSCRIBED") {
        var el = $("#nxpLiveChat");
        if (el) el.innerHTML = "<p class='nxp-note'>You're in live chat.</p>";
      }
    });
  }

  /* ------------------------------------------------ upload / record / snap */
  function uploadVideo(kind) {
    pickFile("video/*").then(function (f) {
      if (!f) { toast("No video picked — tap upload to try again."); return; }
      var title = prompt(kind === "clip" ? "Clip caption:" : "Video title:",
        f.name.replace(/\.[^.]+$/, ""));
      if (title === null) return;
      var desc = kind === "long"
        ? prompt("Description (hashtags welcome):", "") : title;
      if (desc === null) return;
      var sound = prompt("Sound label (optional — name the sound you used; " +
        "NEXT has no licensed sound library yet):", "");
      toast("Uploading video…");
      uploadBlob(f, kind, (f.name.split(".").pop() || "mp4").toLowerCase())
        .then(function (url) {
          var row = { author_id: me.id, kind: "video", video_url: url,
            body: (desc || title || "New video").slice(0, 2000) };
          if (db003) { row.title = (title || "").slice(0, 120);
            row.sound = (sound || "").slice(0, 80) || null; }
          return db.from("posts").insert(row);
        }).then(function (r) {
          if (r.error) throw r.error;
          toast(kind === "clip" ? "Clip live on NEXT Clips."
                                : "Video live on NEXT Watch.");
          goWatch(kind === "clip" ? "clips" : "watch");
        }).catch(function (e) { fail("Uploading video", e); });
    });
  }
  function recordVideo() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
        typeof MediaRecorder === "undefined") {
      toast("Camera recording is not available here — uploading a clip instead.");
      uploadVideo("clip"); return;
    }
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then(function (stream) {
        openModal("<h3>Record a NEXT Clip</h3>" +
          "<video id='nxpRecPreview' autoplay muted playsinline></video>" +
          "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
          "id='nxpRecStart'>⏺ Start</button>" +
          "<button class='btn btn-ghost btn-sm' id='nxpRecStop' disabled>" +
          "⏹ Stop & post</button>" +
          "<button class='btn btn-ghost btn-sm' data-nxp-close>Cancel</button></div>" +
          "<p class='nxp-note'>Your camera, your clip. Nothing posts until " +
          "you hit Stop & post.</p>");
        var preview = $("#nxpRecPreview");
        preview.srcObject = stream;
        var chunks = [], rec = null;
        $("#nxpRecStart").onclick = function () {
          chunks = [];
          rec = new MediaRecorder(stream);
          rec.ondataavailable = function (e) {
            if (e.data.size) chunks.push(e.data); };
          rec.onstop = function () {
            stream.getTracks().forEach(function (t) { t.stop(); });
            var blob = new Blob(chunks, { type: rec.mimeType || "video/webm" });
            var caption = prompt("Clip caption:", "My NEXT Clip");
            if (caption === null) { closeModal(); return; }
            toast("Posting your clip…");
            uploadBlob(blob, "clip",
              /mp4/.test(blob.type) ? "mp4" : "webm").then(function (url) {
              var row = { author_id: me.id, kind: "video", video_url: url,
                body: caption.slice(0, 2000) };
              if (db003) row.title = caption.slice(0, 120);
              return db.from("posts").insert(row);
            }).then(function (r) {
              if (r.error) throw r.error;
              closeModal(); toast("Clip live on NEXT Clips."); goWatch("clips");
            }).catch(function (e) { fail("Posting clip", e); });
          };
          rec.start();
          this.disabled = true; $("#nxpRecStop").disabled = false;
          toast("Recording…");
        };
        $("#nxpRecStop").onclick = function () {
          if (rec && rec.state !== "inactive") rec.stop(); };
        $$("[data-nxp-close]", modal).forEach(function (b) {
          b.onclick = function () {
            stream.getTracks().forEach(function (t) { t.stop(); });
            closeModal(); }; });
      }).catch(function () {
        toast("Camera blocked — allow camera access, or upload a clip.");
        uploadVideo("clip");
      });
  }
  function quickSnap() {
    pickFile("image/*", "environment").then(function (f) {
      if (!f) { toast("No photo picked — tap snap to try again."); return; }
      var where = prompt("Post this snap as: type moment (24h story), " +
        "photo (feed post) — anything else cancels.", "moment");
      if (!where) return;
      where = where.toLowerCase().trim();
      if (where !== "moment" && where !== "photo") {
        toast("Snap cancelled — type moment or photo."); return; }
      toast("Posting snap…");
      uploadBlob(f, "snap", (f.name.split(".").pop() || "jpg").toLowerCase())
        .then(function (url) {
          if (where === "moment")
            return db.from("stories").insert(
              { author_id: me.id, image_url: url });
          if (where === "photo")
            return db.from("posts").insert({ author_id: me.id,
              body: "📷 New photo", image_url: url });
          throw new Error("Type moment or photo.");
        }).then(function (r) {
          if (r.error) throw r.error;
          toast(where === "moment" ? "Moment live for 24 hours."
                                   : "Photo posted to your feed.");
        }).catch(function (e) { fail("Posting snap", e); });
    });
  }

  /* ------------------------------------------------ NEXT Talk (channels) */
  function injectTalk() {
    var view = $("#view-groups"); if (!view || $("#nxpTalk")) return;
    var card = document.createElement("div");
    card.className = "card"; card.id = "nxpTalk";
    card.style.cssText = "margin:12px;padding:16px";
    card.innerHTML = "<h3>💬 NEXT Talk</h3><p class='nxp-note'>Channels " +
      "inside your communities. Join a community, pick it, talk in channels.</p>" +
      "<div class='nxp-row'><select id='nxpTalkGroup' class='nxp-input' " +
      "style='width:auto'></select>" +
      "<button class='btn btn-ghost btn-sm' data-nxp-talk='load'>Load channels</button>" +
      "<button class='btn btn-brand btn-sm' data-nxp-talk='new-channel'>" +
      "＋ Channel</button></div>" +
      "<div id='nxpTalkChannels' class='nxp-row'></div>" +
      "<div class='nxp-chat' id='nxpTalkMsgs'>" +
      "<p class='nxp-note'>Pick a channel to see messages.</p></div>" +
      "<form id='nxpTalkForm'><input class='nxp-input' name='body' required " +
      "maxlength='2000' placeholder='Message the channel…'>" +
      "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
      "type='submit'>Send</button></div></form>";
    view.appendChild(card);
    $("#nxpTalkGroup").onchange = function () {
      // Switching community must never send into the old channel.
      talkChannelId = null;
      if (talkSub) { db.removeChannel(talkSub); talkSub = null; }
      var m = $("#nxpTalkMsgs");
      if (m) m.innerHTML = "<p class='nxp-note'>Pick a channel to see messages.</p>";
      loadTalkChannels();
    };
    loadTalkGroups();
    $("#nxpTalkForm").onsubmit = function (e) {
      e.preventDefault();
      var body = new FormData(e.target).get("body").trim();
      if (!body) return;
      if (!talkChannelId) { toast("Pick a channel first."); return; }
      db.from("channel_messages").insert({ channel_id: talkChannelId,
        sender_id: me.id, body: body.slice(0, 2000) })
        .then(function (r) { if (r.error) fail("Sending message", r.error);
          else { e.target.reset(); loadTalkMsgs(); } });
    };
  }
  function loadTalkGroups() {
    var sel = $("#nxpTalkGroup"); if (!sel) return;
    db.from("group_members").select("group_id,groups(id,name)")
      .eq("user_id", me.id).then(function (r) {
        if (r.error) { sel.innerHTML =
          "<option value=''>Join a community first</option>"; return; }
        var groups = (r.data || []).map(function (x) { return x.groups; })
          .filter(Boolean);
        sel.innerHTML = groups.length ? groups.map(function (g) {
          return "<option value='" + g.id + "'>" + esc(g.name) + "</option>";
        }).join("") : "<option value=''>Join a community first</option>";
        if (groups.length) loadTalkChannels();
      });
  }
  function loadTalkChannels() {
    var gid = ($("#nxpTalkGroup") || {}).value;
    var el = $("#nxpTalkChannels"); if (!el || !gid) return;
    db.from("group_channels").select("*").eq("group_id", gid)
      .order("created_at", { ascending: true })
      .then(function (r) {
        if (r.error) { el.innerHTML =
          "<span class='nxp-note'>NEXT Talk needs database update 004.</span>";
          return; }
        el.innerHTML = (r.data || []).length ? r.data.map(function (c) {
          return "<button class='nxp-tab" +
            (c.id === talkChannelId ? " on" : "") +
            "' data-nxp-channel='" + c.id + "'># " + esc(c.name) + "</button>";
        }).join("") : "<span class='nxp-note'>No channels yet — ＋ Channel makes the first (try #general).</span>";
      });
  }
  function loadTalkMsgs() {
    var el = $("#nxpTalkMsgs"); if (!el || !talkChannelId) return;
    db.from("channel_messages")
      .select("id,sender_id,body,created_at")
      .eq("channel_id", talkChannelId)
      .order("created_at", { ascending: false }).limit(100)
      .then(function (r) {
        if (r.error) { fail("Loading channel", r.error); return; }
        r.data = (r.data || []).slice().reverse();
        el.innerHTML = (r.data || []).length ? r.data.map(function (m) {
          return "<p><b>" + esc(nameOf(m.sender_id)) +
            "</b> " + esc(m.body) + "</p>";
        }).join("") : "<p class='nxp-note'>No messages yet — start it.</p>";
        el.scrollTop = el.scrollHeight;
      });
  }
  function openChannel(id) {
    talkChannelId = id;
    loadTalkChannels(); loadTalkMsgs();
    if (talkSub) db.removeChannel(talkSub);
    talkSub = db.channel("next-talk-" + id)
      .on("postgres_changes", { event: "INSERT", schema: "public",
          table: "channel_messages", filter: "channel_id=eq." + id },
        function () { loadTalkMsgs(); })
      .subscribe();
  }

  /* ------------------------------------------------ NEXT Feed filters */
  function injectFeedFilters() {
    var feed = $("#feed"); if (!feed || $("#nxpFeedFilter")) return;
    var bar = document.createElement("div");
    bar.className = "nxp-tabs"; bar.id = "nxpFeedFilter";
    bar.innerHTML = "<b style='align-self:center'>NEXT Feed:</b>" +
      ["all:All", "photos:📷 Photos", "clips:🎬 Clips", "short:✍️ Short posts"]
      .map(function (x, i) {
        var parts = x.split(":");
        return "<button class='nxp-tab" + (i === 0 ? " on" : "") +
          "' data-nxp-filter='" + parts[0] + "'>" + parts[1] + "</button>";
      }).join("");
    feed.parentNode.insertBefore(bar, feed);
  }
  function applyFeedFilter(filter) {
    $$("#nxpFeedFilter .nxp-tab").forEach(function (b) {
      b.classList.toggle("on", b.dataset.nxpFilter === filter); });
    var posts = (typeof POSTS !== "undefined" ? POSTS : []);
    var keep = {};
    feedFilter(posts, filter).forEach(function (p) { keep[p.id] = 1; });
    $$("#feed [data-post]").forEach(function (card) {
      card.style.display = keep[card.dataset.post] ? "" : "none"; });
    toast(filter === "all" ? "Showing everything."
      : "Showing " + filter + " only.");
  }

  /* ------------------------------------------------ actions */
  document.addEventListener("click", function (e) {
    if (!me) return;
    var t;
    if ((t = e.target.closest("[data-nxp-home]"))) {
      var act = t.dataset.nxpHome;
      if (act === "clips") goWatch("clips");
      else if (act === "watch") goWatch("watch");
      else if (act === "record-clip") recordVideo();
      else if (act === "upload-clip") uploadVideo("clip");
      else if (act === "upload-long") uploadVideo("long");
      else if (act === "add-moment") addMoment();
      else if (act === "post-photo") {
        var photoBtn = $("[data-composer-act='photo']");
        if (photoBtn) photoBtn.click();
        else toast("Photo button is in the composer below.");
      } else if (act === "moments") {
        var stories = $("#storiesRow");
        if (stories) stories.scrollIntoView({ behavior: "smooth" });
        toast("NEXT Moments — tap + Your story, or Add Moment above.");
      }
      return; }
    if ((t = e.target.closest("[data-nxp-watch-action]"))) {
      var wa = t.dataset.nxpWatchAction;
      if (wa === "create-channel") createChannel();
      else if (wa === "upload-first") uploadVideo("long");
      else if (wa === "go-live") {
        var liveBtn = $("#goLiveBtn");
        if (liveBtn) liveBtn.click();
        else toast("Go Live button is at the top of Watch.");
      }
      return; }
    if ((t = e.target.closest("[data-nxp-channel-page]"))) {
      channelPage(t.dataset.nxpChannelPage); return; }
    if ((t = e.target.closest("[data-nxp-tab]"))) {
      var tab = t.dataset.nxpTab;
      if (tab === "upload-clip") uploadVideo("clip");
      else if (tab === "upload-long") uploadVideo("long");
      else if (tab === "record") recordVideo();
      else showTab(tab);
      return; }
    if ((t = e.target.closest("[data-nxp-filter]"))) {
      applyFeedFilter(t.dataset.nxpFilter); return; }
    if ((t = e.target.closest("[data-nxp-watch]"))) {
      var v = videos.find(function (x) { return x.id === t.dataset.nxpWatch; });
      if (v) watchPage(v); else loadVideos().then(function () {
        var v2 = videos.find(function (x) {
          return x.id === t.dataset.nxpWatch; });
        if (v2) watchPage(v2); });
      return; }
    if ((t = e.target.closest("[data-nxp-like]"))) {
      var id = t.dataset.nxpLike, on = liked[id];
      var q = on ? db.from("post_likes").delete()
                     .eq("post_id", id).eq("user_id", me.id)
                 : db.from("post_likes").insert(
                     { post_id: id, user_id: me.id });
      q.then(function (r) { if (r.error) fail("Like", r.error);
        else { liked[id] = on ? 0 : 1;
          t.textContent = /Liked|Like/.test(t.textContent)
            ? (liked[id] ? "❤️ Liked" : "🤍 Like")
            : (liked[id] ? "❤️" : "🤍"); } });
      return; }
    if ((t = e.target.closest("[data-nxp-save]"))) {
      var sid = t.dataset.nxpSave, son = saved[sid];
      var sq = son ? db.from("post_saves").delete()
                       .eq("post_id", sid).eq("user_id", me.id)
                   : db.from("post_saves").insert(
                       { post_id: sid, user_id: me.id });
      sq.then(function (r) { if (r.error) fail("Save", r.error);
        else { saved[sid] = son ? 0 : 1;
          toast(saved[sid] ? "Saved to your collection." : "Removed from Saved.");
          t.textContent = /Saved|Save/.test(t.textContent)
            ? (saved[sid] ? "🔖 Saved" : "Save")
            : (saved[sid] ? "🔖" : "🏷️"); } });
      return; }
    if ((t = e.target.closest("[data-nxp-share]"))) {
      var sv = videos.find(function (x) { return x.id === t.dataset.nxpShare; });
      copyText((sv ? (sv.title || sv.body) + " — " : "") +
        "watch on NEXT: " + location.origin + location.pathname,
        "Share text copied.");
      return; }
    if ((t = e.target.closest("[data-nxp-comments]"))) {
      var cv = videos.find(function (x) {
        return x.id === t.dataset.nxpComments; });
      if (cv) watchPage(cv);
      return; }
    if ((t = e.target.closest("[data-nxp-sound]"))) {
      var clip = t.closest(".nxp-clip");
      var vid = clip && clip.querySelector("video");
      if (vid) { vid.muted = !vid.muted; t.textContent = vid.muted ? "🔇" : "🔊"; }
      return; }
    if ((t = e.target.closest("[data-nxp-save-playlist]"))) {
      saveToPlaylist(t.dataset.nxpSavePlaylist); return; }
    if ((t = e.target.closest("[data-nxp-open-playlist]"))) {
      db.from("playlist_items").select("post_id")
        .eq("playlist_id", t.dataset.nxpOpenPlaylist)
        .then(function (r) {
          if (r.error) { fail("Opening playlist", r.error); return; }
          var ids = (r.data || []).map(function (x) { return x.post_id; });
          if (!ids.length) {
            openModal("<h3>Playlist</h3><p class='nxp-note'>Empty playlist.</p>");
            return; }
          db.from("posts")
            .select("id,author_id,body,title,video_url,created_at")
            .in("id", ids).is("deleted_at", null)
            .then(function (r2) {
              if (r2.error) { fail("Opening playlist", r2.error); return; }
              var items = r2.data || [];
              items.forEach(function (v) {
                if (!videos.some(function (x) { return x.id === v.id; }))
                  videos.push(v); });
          openModal("<h3>Playlist</h3>" + (items.length ? items.map(function (v) {
            return "<div class='person-row'><div class='who'><b>" +
              esc(v.title || v.body || "Untitled") + "</b><span>" +
              esc(nameOf(v.author_id)) + "</span></div>" +
              "<button class='btn btn-ghost btn-sm' data-nxp-watch='" + v.id +
              "'>Watch</button></div>"; }).join("")
            : "<p class='nxp-note'>Empty playlist — save videos into it.</p>") +
            "<div class='nxp-row'><button class='btn btn-brand btn-sm' " +
            "data-nxp-close>Close</button></div>");
            });
        });
      return; }
    if ((t = e.target.closest("[data-nxp-del-playlist]"))) {
      if (!confirm("Delete this playlist? Videos stay on NEXT.")) return;
      db.from("playlists").delete().eq("id", t.dataset.nxpDelPlaylist)
        .eq("owner_id", me.id).then(function (r) {
          if (r.error) fail("Deleting playlist", r.error);
          else { toast("Playlist deleted."); loadPlaylists(); } });
      return; }
    if ((t = e.target.closest("[data-nxp-livechat]"))) {
      joinLiveChat(t.dataset.nxpLivechat); return; }
    if ((t = e.target.closest("[data-nxp-channel]"))) {
      openChannel(t.dataset.nxpChannel); return; }
    if ((t = e.target.closest("[data-nxp-talk]"))) {
      if (t.dataset.nxpTalk === "load") { loadTalkGroups(); loadTalkChannels(); }
      else {
        var gid = ($("#nxpTalkGroup") || {}).value;
        if (!gid) { toast("Join a community first, then make channels."); return; }
        var name = prompt("Channel name (e.g. general):", "general");
        if (!name) return;
        db.from("group_channels").insert({ group_id: gid,
          name: name.replace(/^#/, "").slice(0, 40), created_by: me.id })
          .select("*").single().then(function (r) {
            if (r.error) fail("Creating channel", r.error);
            else { toast("Channel #" + r.data.name + " created.");
              openChannel(r.data.id); } });
      }
      return; }
    if (e.target.closest("[data-nxp-close]")) { closeModal(); return; }
  });

  window.NEXT_PLATFORMS = { saveToPlaylist: saveToPlaylist,
    quickSnap: quickSnap, showTab: showTab };

  function boot(user) {
    if (booted && me && me.id === user.id) return;
    if (!window.NEXT || !window.NEXT.db) return;
    db = window.NEXT.db; me = user; booted = true;
    injectHomeHub();
    loadVideos().then(function () {
      injectWatchTabs(); injectTalk(); injectFeedFilters();
      // NEXT Moments label on the stories row
      var stories = $("#storiesRow, .stories, [data-story]");
      if (stories && !$("#nxpMomentsLabel")) {
        var label = document.createElement("div");
        label.id = "nxpMomentsLabel";
        label.style.cssText = "margin:10px 12px 0;font-weight:800";
        label.textContent = "✨ NEXT Moments — photos & stories";
        var row = stories.closest(".card") || stories.parentNode;
        if (row && row.parentNode) row.parentNode.insertBefore(label, row);
      }
    });
  }
  document.addEventListener("next:session", function (e) { boot(e.detail.user); });
  var tries = 0;
  var iv = setInterval(function () {
    if (booted || ++tries > 40) { clearInterval(iv); return; }
    if (window.NEXT && window.NEXT.user && window.NEXT.user())
      boot(window.NEXT.user());
  }, 500);
})();
