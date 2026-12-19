/* NEXT real backend adapter (phase 1).
   Load AFTER the static NEXT page scripts, with:
     <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
     <script src="next-config.js"></script>
     <script src="next-supabase.js"></script>
   It reuses the existing design/renderers (POSTS, PEOPLE, ME, renderFeed, toast)
   and replaces the in-memory demo feed with Supabase Auth + shared posts,
   comments, likes, saves and follows. Watch/Messages/Marketplace/Events/
   next-live/complete/platforms wire the remaining sections to real tables. */
(function () {
  "use strict";

  var cfg = window.NEXT_SUPABASE || {};
  var configured = cfg.url && cfg.publishableKey &&
    cfg.url.indexOf("YOUR-PROJECT-REF") === -1 &&
    cfg.publishableKey.indexOf("REPLACE_ME") === -1;

  function banner(text) {
    var el = document.createElement("div");
    el.id = "nextRealBanner";
    el.setAttribute("role", "status");
    el.style.cssText = "position:sticky;top:0;z-index:60;background:#123;" +
      "color:#fff;padding:8px 14px;font:600 13px system-ui;text-align:center";
    el.textContent = text;
    document.body.prepend(el);
    return el;
  }

  if (!configured || !window.supabase) {
    banner("NEXT demo — real accounts are not connected yet (missing Supabase config).");
    return;
  }

  var db = window.supabase.createClient(cfg.url, cfg.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  var me = null;        // auth user
  var myProfile = null; // public.profiles row
  var reloadTimer = null;

  /* ---------------------------------------------------------- helpers */
  function initials(name) {
    return String(name || "N").trim().split(/\s+/).slice(0, 2)
      .map(function (w) { return w[0] || ""; }).join("").toUpperCase() || "N";
  }
  // Display names land in innerHTML in the static renderers; strip markup
  // characters at the door (the patcher also escapes them at render).
  function cleanName(name) {
    return String(name || "NEXT member").replace(/[<>&"']/g, "").trim().slice(0, 60) || "NEXT member";
  }
  function minsAgo(iso) {
    return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  }
  function rememberPerson(id, name, username, color) {
    PEOPLE[id] = {
      name: cleanName(name),
      initials: initials(name),
      color: /^c[1-8]$/.test(color || "") ? color : "c2",
      sub: username ? "@" + username : "NEXT member"
    };
  }
  function fail(action, error) {
    console.error("[NEXT]", action, error);
    toast(action + " failed: " + (error && error.message ? error.message : "try again"));
  }

  /* ---------------------------------------------------------- auth gate */
  var gate = document.createElement("div");
  gate.id = "nextAuthGate";
  gate.style.cssText = "position:fixed;inset:0;z-index:100;background:rgba(8,12,24,.72);" +
    "display:none;align-items:center;justify-content:center;padding:18px";
  gate.innerHTML =
    '<form id="nextAuthForm" style="background:#fff;color:#111;border-radius:18px;' +
    'max-width:380px;width:100%;padding:26px;font-family:system-ui">' +
    '<div style="font-size:30px;font-weight:800;letter-spacing:-.5px">NEXT</div>' +
    '<p style="margin:6px 0 18px;color:#445"><b>Guest preview</b> — ' +
    'browse NEXT free first: feed, Clips, Watch, Marketplace and Communities. ' +
    'You are not logged in and this is not an account. Log in or create a ' +
    'free account to post, comment, message, like, join and buy or sell.</p>' +
    '<div id="nextAuthNameWrap" style="display:none">' +
    '<label style="display:block;font-weight:600;margin:10px 0 4px">Your name</label>' +
    '<input id="nextAuthName" autocomplete="name" maxlength="60" ' +
    'style="width:100%;padding:11px;border:1px solid #ccd;border-radius:10px;box-sizing:border-box">' +
    '<label style="display:block;font-weight:600;margin:10px 0 4px">Username (optional)</label>' +
    '<input id="nextAuthUsername" autocomplete="username" maxlength="24" ' +
    'placeholder="letters, numbers, _" ' +
    'style="width:100%;padding:11px;border:1px solid #ccd;border-radius:10px;box-sizing:border-box"></div>' +
    '<label style="display:block;font-weight:600;margin:10px 0 4px">Email</label>' +
    '<input id="nextAuthEmail" type="email" required autocomplete="email" ' +
    'style="width:100%;padding:11px;border:1px solid #ccd;border-radius:10px;box-sizing:border-box">' +
    '<label style="display:block;font-weight:600;margin:10px 0 4px">Password</label>' +
    '<input id="nextAuthPassword" type="password" required minlength="8" ' +
    'autocomplete="current-password" ' +
    'style="width:100%;padding:11px;border:1px solid #ccd;border-radius:10px;box-sizing:border-box">' +
    '<p id="nextAuthMsg" role="alert" style="min-height:20px;color:#b00020;margin:10px 0 0"></p>' +
    '<button id="nextAuthSubmit" type="submit" style="width:100%;margin-top:8px;padding:12px;' +
    'border:0;border-radius:10px;background:#1463ff;color:#fff;font-weight:700;font-size:16px">' +
    'Log in</button>' +
    '<button id="nextAuthForgot" type="button" style="width:100%;margin-top:6px;padding:6px;' +
    'border:0;background:none;color:#445;font-weight:600">Forgot password?</button>' +
    '<button id="nextAuthToggle" type="button" style="width:100%;margin-top:10px;padding:10px;' +
    'border:0;background:none;color:#1463ff;font-weight:600">New to NEXT? Create account</button>' +
    '<button id="nextAuthClose" type="button" style="width:100%;margin-top:4px;padding:10px;' +
    'border:1px solid #ccd;border-radius:10px;background:#fff;color:#111;font-weight:700">' +
    'Keep browsing as guest</button>' +
    "</form>";
  document.body.appendChild(gate);

  var mode = "login";
  var msg = gate.querySelector("#nextAuthMsg");

  /* ------------------------------------------- guest-first browsing
     Signed-out visitors SEE NEXT first (feed, Clips, Watch, Marketplace,
     Communities). The auth form is a modal shown only when a guest tries
     an action that needs an account, or taps Log in / Create account. */
  var guestBar = document.createElement("div");
  guestBar.id = "nextGuestBar";
  guestBar.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);" +
    "bottom:78px;z-index:90;display:none;align-items:center;gap:10px;" +
    "background:#111827;color:#fff;border-radius:999px;padding:8px 8px 8px 16px;" +
    "font:600 13px system-ui;box-shadow:0 8px 30px rgba(0,0,0,.35);" +
    "max-width:calc(100vw - 24px);white-space:nowrap";
  guestBar.innerHTML =
    "<span>Guest preview — browse free</span>" +
    '<button id="nextGuestLogin" type="button" style="border:0;border-radius:999px;' +
    'padding:8px 14px;background:#fff;color:#111;font-weight:700">Log in</button>' +
    '<button id="nextGuestSignup" type="button" style="border:0;border-radius:999px;' +
    'padding:8px 14px;background:#1463ff;color:#fff;font-weight:700">Create account</button>';
  document.body.appendChild(guestBar);

  var guestHub = null;
  function injectGuestHub() {
    if (guestHub) { guestHub.style.display = ""; return; }
    var home = document.querySelector("#view-home");
    if (!home) return;
    guestHub = document.createElement("div");
    guestHub.id = "nextGuestHub";
    guestHub.className = "card";
    guestHub.style.cssText = "padding:16px;margin-bottom:14px";
    guestHub.innerHTML =
      "<h2 style='margin:0 0 4px;font-size:20px'>Welcome to NEXT</h2>" +
      "<p style='margin:0 0 12px;color:#445'>Everything in one app. " +
      "Look around free — no account needed to browse.</p>" +
      "<div style='display:flex;gap:8px;flex-wrap:wrap'>" +
      [["watch", "🎬 Clips"], ["watch", "▶️ Watch"],
       ["marketplace", "🛍️ Marketplace"], ["groups", "👥 Communities"]]
        .map(function (x) {
          return "<button type='button' class='btn btn-ghost btn-sm' " +
            "data-guest-nav='" + x[0] + "'>" + x[1] + "</button>";
        }).join("") + "</div>";
    home.insertBefore(guestHub, home.firstChild);
  }

  function setMode(next) {
    mode = next;
    gate.querySelector("#nextAuthNameWrap").style.display =
      mode === "signup" ? "" : "none";
    gate.querySelector("#nextAuthSubmit").textContent =
      mode === "signup" ? "Create my NEXT account" : "Log in";
    gate.querySelector("#nextAuthToggle").textContent = mode === "signup"
      ? "Already have an account? Log in" : "New to NEXT? Create account";
  }
  function showAuth(reason, startMode) {
    if (startMode) setMode(startMode);
    msg.style.color = "#1463ff";
    msg.textContent = reason || "";
    gate.style.display = "flex";
    var email = gate.querySelector("#nextAuthEmail");
    if (email && email.focus) email.focus();
  }
  function hideAuth() { gate.style.display = "none"; }
  gate.querySelector("#nextAuthClose").addEventListener("click", hideAuth);
  gate.addEventListener("click", function (e) { if (e.target === gate) hideAuth(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") hideAuth();
  });
  guestBar.querySelector("#nextGuestLogin").addEventListener("click", function () {
    showAuth("", "login");
  });
  guestBar.querySelector("#nextGuestSignup").addEventListener("click", function () {
    showAuth("", "signup");
  });

  /* Actions that need an account. Everything else — browsing Home,
     Clips/Watch, Marketplace, Communities, Events, search, share —
     stays open to guests. Capture phase so demo handlers never fire. */
  var GATED = [
    ["[data-nav='messages']", "Log in to message people on NEXT."],
    ["[data-nav='notifications']", "Log in to see your notifications."],
    ["[data-nav='profile']", "Create your free NEXT profile, or log in."],
    ["#postBtn", "Log in to post on NEXT."],
    ["[data-composer-act]", "Log in to post photos, videos or go live."],
    ["#aiDraftBtn", "Log in to use NEXT AI."],
    ["[data-act='like']", "Log in to like posts."],
    ["[data-act='save']", "Log in to save posts."],
    ["[data-act='comment']", "Log in to comment."],
    ["[data-follow]", "Log in to follow people."],
    ["[data-real-follow]", "Log in to follow people."],
    ["#createGroupBtn", "Log in to create a community."],
    ["[data-join]", "Log in to join communities."],
    ["#sellBtn", "Log in to sell on Marketplace."],
    ["[data-msg-seller]", "Log in to message sellers."],
    ["#goLiveBtn", "Log in to go live."],
    ["[data-rsvp]", "Log in to RSVP to events."],
    ["#markReadBtn", "Log in to see your notifications."],
    ["#chatCall", "Log in to call people on NEXT."],
    ["#chatVideo", "Log in to video-call people on NEXT."]
  ];
  document.addEventListener("click", function (e) {
    if (me) return;
    var nav = e.target.closest && e.target.closest("[data-guest-nav]");
    if (nav) {
      var target = document.querySelector(
        "#bottomNav [data-nav='" + nav.dataset.guestNav + "']") ||
        document.querySelector("[data-nav='" + nav.dataset.guestNav + "']");
      if (target) target.click();
      return;
    }
    for (var i = 0; i < GATED.length; i++) {
      if (e.target.closest && e.target.closest(GATED[i][0])) {
        e.preventDefault(); e.stopPropagation();
        showAuth(GATED[i][1]);
        return;
      }
    }
  }, true);
  document.addEventListener("submit", function (e) {
    if (me) return;
    if (e.target.closest &&
        e.target.closest("[data-comment-form],#chatForm,#sellForm,#adForm")) {
      e.preventDefault(); e.stopPropagation();
      showAuth("Log in to join in on NEXT — browsing stays free.");
    }
  }, true);

  gate.querySelector("#nextAuthToggle").addEventListener("click", function () {
    setMode(mode === "login" ? "signup" : "login");
    msg.style.color = "#b00020"; msg.textContent = "";
  });

  gate.querySelector("#nextAuthForgot").addEventListener("click", function () {
    var email = gate.querySelector("#nextAuthEmail").value.trim();
    if (!email) { msg.textContent = "Type your email first, then tap Forgot password."; return; }
    db.auth.resetPasswordForEmail(email,
      { redirectTo: location.origin + location.pathname }).then(function (r) {
        msg.style.color = r.error ? "#b00020" : "#1463ff";
        msg.textContent = r.error ? r.error.message
          : "Reset email sent — check your inbox.";
      }).catch(function () { msg.textContent = "Network problem — try again."; });
  });
  gate.querySelector("#nextAuthForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = gate.querySelector("#nextAuthEmail").value.trim();
    var password = gate.querySelector("#nextAuthPassword").value;
    var btn = gate.querySelector("#nextAuthSubmit");
    btn.disabled = true; msg.textContent = "";
    var done = function () { btn.disabled = false; };

    if (mode === "signup") {
      var name = gate.querySelector("#nextAuthName").value.trim();
      var username = gate.querySelector("#nextAuthUsername").value.trim().toLowerCase();
      if (!name) { msg.textContent = "Put your name in so people know who you are."; done(); return; }
      if (username && !/^[a-z0-9_]{3,24}$/.test(username)) {
        msg.textContent = "Username: 3–24 letters, numbers or underscores."; done(); return;
      }
      db.auth.signUp({
        email: email, password: password,
        options: {
          emailRedirectTo: location.origin + location.pathname,
          data: { display_name: name, username: username || null }
        }
      }).then(function (r) {
        done();
        if (r.error) { msg.textContent = r.error.message; return; }
        if (!r.data.session) {
          msg.style.color = "#1463ff";
          msg.textContent = "Account made — check your email to confirm, then log in.";
        }
        // With a session, onAuthStateChange below takes over.
      }).catch(function () { done();
        msg.textContent = "Network problem — check connection and try again."; });
    } else {
      db.auth.signInWithPassword({ email: email, password: password }).then(function (r) {
        done();
        if (r.error) msg.textContent = r.error.message +
          " Forgot it? Tap Forgot password below.";
      }).catch(function () { done();
        msg.textContent = "Network problem — check connection and try again."; });
    }
  });

  /* ---------------------------------------------------------- profile */
  function ensureProfile() {
    return db.from("profiles").select("*").eq("id", me.id).maybeSingle()
      .then(function (r) {
        if (r.error) throw r.error;
        if (r.data) return r.data;
        // Trigger normally creates this; self-heal if it ever misses.
        var meta = me.user_metadata || {};
        return db.from("profiles")
          .insert({ id: me.id, display_name: cleanName(meta.display_name ||
                    (me.email || "NEXT member").split("@")[0]) })
          .select("*").single()
          .then(function (r2) { if (r2.error) throw r2.error; return r2.data; });
      });
  }

  function paintMe() {
    ME.name = cleanName(myProfile.display_name);
    ME.initials = initials(myProfile.display_name);
    ME.color = myProfile.color || "c1";
    rememberPerson(me.id, myProfile.display_name, myProfile.username, myProfile.color);

    document.querySelectorAll(".me-chip b").forEach(function (el) { el.textContent = ME.name; });
    document.querySelectorAll(".me-chip span span").forEach(function (el) {
      el.textContent = "View your profile"; });
    var head = document.querySelector("#view-profile .profile-head");
    if (head) {
      head.querySelector("h2").textContent = ME.name;
      head.querySelector("p").textContent =
        [myProfile.location, myProfile.bio].filter(Boolean).join(" · ") ||
        (myProfile.username ? "@" + myProfile.username : "NEXT member");
      var av = head.querySelector(".avatar");
      if (av) av.textContent = ME.initials;
    }
    var composer = document.getElementById("composerText");
    if (composer) composer.placeholder = "What's on your mind, " +
      ME.name.split(" ")[0] + "?";

    // Real follower/following counts instead of the demo 312/148.
    Promise.all([
      db.from("follows").select("*", { count: "exact", head: true })
        .eq("followee_id", me.id),
      db.from("follows").select("*", { count: "exact", head: true })
        .eq("follower_id", me.id)
    ]).then(function (rs) {
      var stats = document.querySelectorAll("#view-profile .profile-stats b");
      if (stats[0] && rs[0].count != null) stats[0].textContent = rs[0].count;
      if (stats[1] && rs[1].count != null) stats[1].textContent = rs[1].count;
    });
  }

  /* ---------------------------------------------------------- feed sync */
  function loadFeed() {
    return db.from("next_feed").select("*")
      .order("created_at", { ascending: false }).limit(50)
      .then(function (r) {
        if (r.error) throw r.error;
        var rows = r.data || [];
        var ids = rows.map(function (p) { return p.id; });
        var commentsQ = ids.length
          ? db.from("comments")
              .select("id,post_id,author_id,body,created_at")
              .in("post_id", ids).is("deleted_at", null)
              .order("created_at", { ascending: true })
          : Promise.resolve({ data: [] });
        return commentsQ.then(function (cr) {
          if (cr.error) throw cr.error;
          var authorIds = [];
          (cr.data || []).forEach(function (c) {
            if (authorIds.indexOf(c.author_id) < 0) authorIds.push(c.author_id);
          });
          var profQ = authorIds.length
            ? db.from("profiles").select("id,display_name,username,color")
                .in("id", authorIds)
            : Promise.resolve({ data: [] });
          return profQ.then(function (pr2) {
            (pr2.data || []).forEach(function (pr) {
              rememberPerson(pr.id, pr.display_name, pr.username, pr.color);
            });
            var byPost = {};
            (cr.data || []).forEach(function (c) {
              (byPost[c.post_id] = byPost[c.post_id] || []).push({
                who: c.author_id === me.id ? "me" : c.author_id, text: c.body
              });
            });
            return byPost;
          });
        }).then(function (byPost) {
          POSTS.length = 0;
          rows.forEach(function (p) {
            rememberPerson(p.author_id, p.author_name, p.author_username, p.author_color);
            POSTS.push({
              id: p.id,
              who: p.author_id === me.id ? "me" : p.author_id,
              rel: p.author_id === me.id ? "me" : "following",
              mins: minsAgo(p.created_at),
              audience: (p.audience || "public").replace(/^./, function (c) { return c.toUpperCase(); }),
              text: p.body,
              kind: p.kind || "post",
              video_url: p.video_url || null,
              bizName: p.biz_name || null,
              title: p.title || null,
              sound: p.sound || null,
              img: /^https:\/\/[^\s"'<>]+$/.test(p.image_url || "") ? p.image_url : null,
              imgAlt: "",
              likes: Number(p.like_count) || 0,
              liked: !!p.liked_by_me,
              saved: !!p.saved_by_me,
              shares: 0,
              comments: byPost[p.id] || []
            });
          });
          renderFeed();
        });
      })
      .catch(function (e) { fail("Loading the feed", e); });
  }

  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(loadFeed, 400);
  }

  function subscribeRealtime() {
    db.channel("next-feed")
      .on("postgres_changes",
          { event: "*", schema: "public", table: "posts" }, scheduleReload)
      .on("postgres_changes",
          { event: "*", schema: "public", table: "comments" }, scheduleReload)
      .on("postgres_changes",
          { event: "*", schema: "public", table: "post_likes" }, scheduleReload)
      .subscribe();
  }

  /* ------------------------------------------------- people suggestions */
  function loadSuggestions() {
    var wrap = document.getElementById("suggestList");
    if (!wrap) return;
    Promise.all([
      db.from("profiles").select("id,display_name,username,color")
        .neq("id", me.id).order("created_at", { ascending: false }).limit(8),
      db.from("follows").select("followee_id").eq("follower_id", me.id)
    ]).then(function (rs) {
      if (rs[0].error) throw rs[0].error;
      var mine = {};
      (rs[1].data || []).forEach(function (f) { mine[f.followee_id] = true; });
      var people = rs[0].data || [];
      wrap.innerHTML = people.length ? people.map(function (p) {
        rememberPerson(p.id, p.display_name, p.username, p.color);
        var on = !!mine[p.id];
        return '<div class="person-row">' + avatarHTML(PEOPLE[p.id], "av-40") +
          '<div class="who"><b></b><span>' +
          (p.username ? "@" + p.username : "NEXT member") + "</span></div>" +
          '<button class="btn btn-sm ' + (on ? "btn-ghost" : "btn-brand") +
          '" data-real-follow="' + p.id + '">' + (on ? "Following" : "Follow") +
          "</button></div>";
      }).join("") : '<p style="color:#667;margin:6px 2px">No other members yet — invite somebody.</p>';
      // Names via textContent, never innerHTML.
      wrap.querySelectorAll(".person-row").forEach(function (row, i) {
        row.querySelector("b").textContent = cleanName(people[i].display_name);
      });
    }).catch(function (e) { console.error("[NEXT] suggestions", e); });
  }

  /* ------------------------------------------- intercept demo actions
     Capture phase + stopPropagation keeps the static page's in-memory
     handlers from also firing. Comment toggle is left to the page. */
  document.addEventListener("click", function (e) {
    if (!me) return;

    var followBtn = e.target.closest("[data-real-follow]");
    if (followBtn) {
      e.stopPropagation();
      var target = followBtn.dataset.realFollow;
      var label = followBtn.textContent.trim();
      var on = /Following|Subscribed|✓/.test(label);
      var q = on
        ? db.from("follows").delete().eq("follower_id", me.id).eq("followee_id", target)
        : db.from("follows").insert({ follower_id: me.id, followee_id: target });
      q.then(function (r) {
        if (r.error) return fail(on ? "Unfollow" : "Follow", r.error);
        followBtn.textContent = /Subscribed|Subscribe/.test(label)
          ? (on ? "Subscribe" : "Subscribed ✓")
          : label.length <= 2 ? (on ? "＋" : "✓")
          : (on ? "Follow" : "Following");
        if (followBtn.className.indexOf("btn") !== -1)
          followBtn.className = "btn btn-sm " + (on ? "btn-brand" : "btn-ghost");
        paintMe();
        document.dispatchEvent(new CustomEvent("next-follow",
          { detail: { id: target, on: !on } }));
      });
      return;
    }

    if (e.target.closest("#postBtn")) {
      e.stopPropagation(); e.preventDefault();
      var box = document.getElementById("composerText");
      var text = box.value.trim();
      if (!text) return;
      var btn = document.getElementById("postBtn");
      btn.disabled = true;
      var audEl = document.getElementById("nxAudience");
      var audience = audEl ? audEl.value : "public";
      var row = { author_id: me.id, body: text.slice(0, 2000),
                  audience: audience };
      db.from("posts").insert(row)
        // Never retry a private post as public: fail closed, keep draft.
        .then(function (r) {
          btn.disabled = false;
          if (r.error) return fail("Posting", r.error);
          box.value = "";
          toast(audience === "public"
            ? "Your post is live on NEXT — everybody can see it."
            : "Posted to " + audience + " only.");
          loadFeed();
        });
      return;
    }

    var actBtn = e.target.closest("[data-act]");
    if (!actBtn) return;
    var card = actBtn.closest("[data-post]");
    if (!card) return;
    var postId = card.dataset.post;
    var post = POSTS.find(function (p) { return String(p.id) === String(postId); });
    if (!post) return;
    var act = actBtn.dataset.act;

    if (act === "like" || act === "save") {
      e.stopPropagation(); e.preventDefault();
      if (actBtn.dataset.pending) return; actBtn.dataset.pending = "1";
      var table = act === "like" ? "post_likes" : "post_saves";
      var isOn = act === "like" ? post.liked : post.saved;
      var query = isOn
        ? db.from(table).delete().eq("post_id", postId).eq("user_id", me.id)
        : db.from(table).insert({ post_id: postId, user_id: me.id });
      query.then(function (r) {
        delete actBtn.dataset.pending;
        if (r.error) return fail(act === "like" ? "Like" : "Save", r.error);
        if (act === "like") { post.liked = !isOn; post.likes += isOn ? -1 : 1; }
        else { post.saved = !isOn; toast(isOn ? "Removed from Saved." : "Saved to your collection."); }
        syncPost(post);
        if (act === "save" && typeof feedMode !== "undefined" && feedMode === "saved") renderFeed();
      });
    } else if (act === "share") {
      e.stopPropagation(); e.preventDefault();
      var shareText = personOf(post).name + " on NEXT: " + post.text + "\n" + location.href;
      function copyFallback() {
        var ta = document.createElement("textarea"); ta.value = shareText;
        ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy");
          toast("Post copied — paste it anywhere to share."); }
        catch (e) { toast("Copy blocked — long-press the post text to share."); }
        ta.remove();
      }
      if (navigator.share) navigator.share({ title: "NEXT", text: shareText })
        .catch(function (e) { if (!e || e.name !== "AbortError") copyFallback(); });
      else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareText)
          .then(function () { toast("Post copied — paste it anywhere to share."); },
                copyFallback);
      } else copyFallback();
    }
    // act === "comment": the page's own toggle handler opens the box.
  }, true);

  document.addEventListener("submit", function (e) {
    var form = e.target.closest("[data-comment-form]");
    if (!form || !me) return;
    e.stopPropagation(); e.preventDefault();
    var card = form.closest("[data-post]");
    var input = form.querySelector("input");
    var text = input.value.trim();
    if (!text || !card || form.dataset.pending) return;
    form.dataset.pending = "1";
    db.from("comments")
      .insert({ post_id: card.dataset.post, author_id: me.id, body: text.slice(0, 1000) })
      .then(function (r) {
        delete form.dataset.pending;
        if (r.error) return fail("Comment", r.error);
        input.value = "";
        toast("Comment posted.");
        loadFeed().then(function () {
          document.querySelectorAll('[data-post="' + card.dataset.post + '"] [data-comments]')
            .forEach(function (b) { b.classList.add("open"); });
        });
      });
  }, true);

  /* ---------------------------------------------------------- sign out */
  function addSignOut() {
    if (document.getElementById("nextSignOut")) return;
    var head = document.querySelector("#view-profile .profile-head");
    if (!head) return;
    var b = document.createElement("button");
    b.id = "nextSignOut";
    b.className = "btn btn-ghost btn-sm";
    b.textContent = "Log out";
    b.style.marginTop = "10px";
    b.addEventListener("click", function () {
      b.disabled = true; b.textContent = "Logging out…";
      db.auth.signOut().then(function (r) {
        if (r && r.error) { b.disabled = false; b.textContent = "Log out";
          toast("Logout failed: " + r.error.message); return; }
        // Full reload: no previous user's posts/messages/profile can leak
        // to the next account on this phone.
        location.reload();
      }).catch(function () { b.disabled = false; b.textContent = "Log out";
        toast("Logout failed — check connection."); });
    });
    head.appendChild(b);
  }

  /* ---------------------------------------------------------- boot */
  var bootedFor = null;
  function onSession(session) {
    if (!session) {
      me = null; myProfile = null; bootedFor = null;
      // Signed out = Guest preview, never a fake named profile.
      ME.name = "Guest"; ME.initials = "G";
      document.querySelectorAll(".me-chip b").forEach(function (el) {
        el.textContent = "Guest"; });
      document.querySelectorAll(".me-chip span span").forEach(function (el) {
        el.textContent = "Guest preview — log in"; });
      var gh = document.querySelector("#view-profile .profile-head");
      if (gh) { gh.querySelector("h2").textContent = "Guest";
        gh.querySelector("p").textContent =
          "Guest preview — this is not an account. Log in or create yours free.";
        var gav = gh.querySelector(".avatar"); if (gav) gav.textContent = "G"; }
      var gc = document.getElementById && document.getElementById("composerText");
      if (gc) gc.placeholder = "Log in to post on NEXT";
      hideAuth();
      guestBar.style.display = "flex";
      injectGuestHub();
      return;
    }
    hideAuth();
    guestBar.style.display = "none";
    if (guestHub) guestHub.style.display = "none";
    document.dispatchEvent(new CustomEvent("next:session",
      { detail: { user: session.user } }));
    if (bootedFor === session.user.id) return;
    bootedFor = session.user.id;
    me = session.user;
    POSTS.length = 0; renderFeed();
    STORIES.length = 0;
    STORIES.push({ who: "me", label: "Your story", add: true });
    renderStories();
    var sg = document.getElementById("suggestList");
    if (sg) sg.innerHTML = '<p style="color:#667;margin:6px 2px">Loading real members…</p>';
    ensureProfile()
      .then(function (profile) {
        myProfile = profile;
        var bn = banner("NEXT is live — real accounts, posts, messages, calls and video.");
        setTimeout(function () { bn.remove(); }, 4000);
        paintMe();
        addSignOut();
        return loadFeed();
      })
      .then(function () { loadSuggestions(); subscribeRealtime(); })
      .catch(function (e) { fail("Starting NEXT", e); });
  }

  // Shared handle for next-live.js (calls, video generator, every section).
  window.NEXT = { db: db, showAuth: showAuth,
                  user: function () { return me; },
                  profile: function () { return myProfile; },
                  loadFeed: loadFeed };
  db.auth.getSession().then(function (r) { onSession(r.data.session); });
  db.auth.onAuthStateChange(function (_event, session) { onSession(session); });
})();
