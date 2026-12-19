/* NEXT Complete — interests, privacy, feed control, smart picks/search,
   premium/creator waitlists, featured listings, post tools.
   Loads after next-live.js. $0: ranking runs on the user's device from real
   NEXT data (labelled honestly, no cloud AI claim). Features that need
   supabase/004_next_reconcile.sql degrade with an honest message until the
   parent runs it; everything else keeps working. */
(function () {
  "use strict";

  /* ------------------------------------------------ pure logic (tested) */
  function tokens(s) {
    return String(s || "").toLowerCase().split(/[^a-z0-9#]+/)
      .filter(function (w) { return w.length > 0; });
  }
  function scoreText(query, text) {
    var q = tokens(query), t = String(text || "").toLowerCase(), score = 0;
    q.forEach(function (w) {
      if (t.indexOf(w) !== -1) score += w[0] === "#" ? 3 : 2;
      else if (t.split(/\W+/).some(function (x) {
        return x.indexOf(w.slice(0, 4)) === 0 && w.length > 3; })) score += 1;
    });
    return score;
  }
  function rankSearch(query, items) {
    return items.map(function (it) {
      return { item: it, score: scoreText(query,
        [it.title, it.name, it.body, it.description,
         (it.interests || []).join(" ")].join(" ")) };
    }) // keep DB matches; rank, never discard short queries
      .sort(function (a, b) { return b.score - a.score; })
      .map(function (x) { return x.item; });
  }
  function recommendPeople(me, profiles, followingIds, followerIds) {
    var mine = (me && me.interests) || [];
    return profiles.filter(function (p) { return p.id !== (me && me.id); })
      .map(function (p) {
        var shared = (p.interests || []).filter(function (i) {
          return mine.indexOf(i) !== -1; }).length;
        var mutual = (followerIds[p.id] && !followingIds[p.id]) ? 2 : 0;
        return { p: p, score: shared * 3 + mutual +
          (followingIds[p.id] ? -10 : 0) };
      }).filter(function (x) { return x.score > -10; })
      .sort(function (a, b) { return b.score - a.score; })
      .map(function (x) { return x.p; });
  }
  function trendingTags(posts) {
    var counts = {};
    posts.forEach(function (p) {
      (String(p.body || p.text || "").match(/#[a-z0-9_]+/gi) || [])
        .forEach(function (tag) {
          tag = tag.toLowerCase(); counts[tag] = (counts[tag] || 0) + 1; });
      tokens(p.body || p.text).forEach(function (w) {
        if (w.length > 4) counts[w] = (counts[w] || 0) + 0.5; });
    });
    return Object.keys(counts).sort(function (a, b) {
      return counts[b] - counts[a]; }).slice(0, 8);
  }
  function adVisible(index, frequency) {
    if (frequency === "off") return false;
    if (frequency === "fewer") return index % 3 === 0;
    return true;
  }
  function canMessage(privacy, iFollowThem, theyFollowMe) {
    if (privacy === "nobody") return false;
    if (privacy === "followers") return !!theyFollowMe;
    if (privacy === "friends") return !!(iFollowThem && theyFollowMe);
    return true;
  }
  var LOGIC = { tokens: tokens, scoreText: scoreText, rankSearch: rankSearch,
    recommendPeople: recommendPeople, trendingTags: trendingTags,
    adVisible: adVisible, canMessage: canMessage };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = LOGIC; return;
  }
  window.NEXT_COMPLETE_LOGIC = LOGIC;
  if (typeof document === "undefined") return;

  /* ------------------------------------------------ browser module */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;"); };
  var db = null, me = null, booted = false, db003 = true;
  var myProfile = {}, settings = { feed_mode: "foryou",
    ad_frequency: "normal", show_suggested: true };
  var following = {}, followers = {}, blocked = {}, premium = {};
  document.addEventListener("next-follow", function (e) {
    if (!e.detail) return;
    if (e.detail.on) following[e.detail.id] = 1;
    else delete following[e.detail.id]; });
  var INTERESTS = ["Music", "Sports", "Cars & bikes", "Food", "Tech",
    "Business", "Comedy", "Gaming", "Fitness", "Fashion", "Movies",
    "Local Philly", "DIY & trades", "Crypto", "Faith", "Family"];

  function is003Error(e) {
    return /relation|does not exist|schema cache|column/i
      .test((e && e.message) || "");
  }
  function fail(what, e) {
    console.error("[NEXT complete]", what, e);
    if (is003Error(e)) { db003 = false;
      toast(what + " needs database update 004 — everything else still works.");
    } else toast(what + " failed: " + ((e && e.message) || "try again"));
  }
  function copyText(text, okMsg) {
    function done() { toast(okMsg); }
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(text).then(done, function () {
        toast("Copy blocked by the browser — long-press to copy."); });
    else toast("Copy not available here — long-press to copy.");
  }

  var css = document.createElement("style");
  css.textContent =
    ".nxc-card{margin:12px;padding:16px}.nxc-card h3{margin:0 0 6px}" +
    ".nxc-note{font-size:12.5px;opacity:.75;margin:6px 0}" +
    ".nxc-chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}" +
    ".nxc-chip{border:1px solid var(--line,#ccd);background:var(--card2,#f4f6fa);" +
    "color:inherit;border-radius:99px;padding:8px 14px;font-weight:600;cursor:pointer}" +
    ".nxc-chip.on{background:#1463ff;color:#fff;border-color:#1463ff}" +
    ".nxc-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}" +
    ".nxc-row select{padding:9px;border-radius:10px;border:1px solid var(--line,#ccd);" +
    "background:var(--card2,#f4f6fa);color:inherit}" +
    ".nxc-tier{border:1px solid var(--line,#ccd);border-radius:14px;padding:14px;flex:1;min-width:150px}" +
    ".nxc-tier b{font-size:17px}.nxc-menu{position:absolute;right:8px;top:8px;z-index:5}" +
    ".nxc-postwrap{position:relative}";
  document.head.appendChild(css);

  /* ------------------------------------------------ data load */
  function loadAll() {
    var jobs = [
      db.from("profiles").select(
        "id,display_name,username,bio,location,avatar_url,interests," +
        "profile_visibility,message_privacy,account_type")
        .eq("id", me.id).maybeSingle()
        .then(function (r) {
          if (r.error) { if (is003Error(r.error)) db003 = false; throw r.error; }
          myProfile = r.data || {}; }),
      db.from("user_settings").select("*").eq("user_id", me.id).maybeSingle()
        .then(function (r) {
          if (r.error) { if (is003Error(r.error)) db003 = false; return; }
          if (r.data) settings = r.data; }),
      db.from("follows").select("followee_id").eq("follower_id", me.id)
        .then(function (r) { (r.data || []).forEach(function (x) {
          following[x.followee_id] = 1; }); }),
      db.from("follows").select("follower_id").eq("followee_id", me.id)
        .then(function (r) { (r.data || []).forEach(function (x) {
          followers[x.follower_id] = 1; }); }),
      db.from("blocks").select("blocked_id").eq("blocker_id", me.id)
        .then(function (r) { (r.data || []).forEach(function (x) {
          blocked[x.blocked_id] = 1; }); }),
      db.from("premium_interest").select("plan").eq("user_id", me.id)
        .then(function (r) { if (r.error) { if (is003Error(r.error)) db003 = false; return; }
          (r.data || []).forEach(function (x) { premium[x.plan] = 1; }); })
    ];
    return Promise.allSettled(jobs);
  }

  function saveSettings(patch) {
    Object.assign(settings, patch);
    applyFeedPrefs();
    if (!db003) { toast("Saved on this phone. Database update 004 makes it stick everywhere.");
      try { localStorage.setItem("nxc-settings", JSON.stringify(settings)); } catch (e) {}
      return Promise.resolve(); }
    return db.from("user_settings").upsert(Object.assign(
      { user_id: me.id }, settings)).then(function (r) {
        if (r.error) fail("Saving feed settings", r.error);
        else toast("Feed settings saved."); });
  }
  function saveProfile(patch, okMsg) {
    Object.assign(myProfile, patch);
    return db.from("profiles").update(patch).eq("id", me.id)
      .then(function (r) {
        if (r.error) { fail("Saving profile", r.error); return false; }
        toast(okMsg || "Saved."); return true; });
  }

  /* ------------------------------------------------ home: control + picks */
  function injectHome() {
    var feed = $("#feed"); if (!feed || $("#nxcHome")) return;
    var wrap = document.createElement("div"); wrap.id = "nxcHome";
    wrap.innerHTML =
      "<div class='card nxc-card' id='nxcOnboard' style='display:none'>" +
      "<h3>Make NEXT yours</h3><p class='nxc-note'>Pick what you're into. " +
      "Your feed, people and groups get picked from real NEXT members — " +
      "ranked on your phone, not sold to advertisers.</p>" +
      "<div class='nxc-chips' id='nxcInterestChips'></div>" +
      "<div class='nxc-row'><button class='btn btn-brand btn-sm' " +
      "data-nxc='save-interests'>Save my interests</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='skip-onboard'>Skip for now</button>" +
      "</div></div>" +
      "<div class='card nxc-card'><h3>Your feed, your rules</h3>" +
      "<div class='nxc-row'><label>Ads <select id='nxcAdFreq'>" +
      "<option value='normal'>Normal</option><option value='fewer'>Fewer ads</option>" +
      "<option value='off'>No ads in my feed</option></select></label>" +
      "<label><input type='checkbox' id='nxcSuggested'> Suggested people</label>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='invite'>Copy invite link</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='snap'>📷 Quick snap</button>" +
      "</div><p class='nxc-note'>Friends = people who follow each other. " +
      "Latest = straight chronological, no ranking. You choose.</p>" +
      "<div id='nxcTrending' class='nxc-chips'></div></div>" +
      "<div class='card nxc-card' id='nxcPicks'><h3>Smart picks for you</h3>" +
      "<p class='nxc-note'>Real members and groups, ranked on your device " +
      "from your interests and follows.</p><div id='nxcPickList'>Loading…</div>" +
      "<div class='nxc-row'><button class='btn btn-ghost btn-sm' " +
      "data-nxc='refresh-picks'>Refresh picks</button></div></div>";
    feed.parentNode.insertBefore(wrap, feed);
    renderInterestChips($("#nxcInterestChips"), myProfile.interests || []);
    $("#nxcAdFreq").value = settings.ad_frequency;
    $("#nxcSuggested").checked = settings.show_suggested !== false;
    $("#nxcAdFreq").onchange = function () {
      saveSettings({ ad_frequency: this.value }); };
    $("#nxcSuggested").onchange = function () {
      saveSettings({ show_suggested: this.checked }); };
    var onboard = $("#nxcOnboard");
    var skipped = false;
    try { skipped = localStorage.getItem("nxc-onboard-skip") === "1"; } catch (e) {}
    if (!(myProfile.interests || []).length && !skipped)
      onboard.style.display = "";
    loadPicks(); loadTrending();
  }
  function renderInterestChips(el, selected) {
    if (!el) return;
    el.innerHTML = INTERESTS.map(function (i) {
      return "<button type='button' class='nxc-chip" +
        (selected.indexOf(i) !== -1 ? " on" : "") +
        "' data-nxc-interest='" + esc(i) + "'>" + esc(i) + "</button>";
    }).join("");
  }
  function pickedInterests(scope) {
    return $$("[data-nxc-interest].on", scope || document)
      .map(function (b) { return b.dataset.nxcInterest; });
  }
  function loadTrending() {
    var el = $("#nxcTrending"); if (!el) return;
    var posts = (typeof POSTS !== "undefined" ? POSTS : []);
    var tags = trendingTags(posts);
    el.innerHTML = tags.length
      ? "<b style='align-self:center'>Trending on NEXT:</b>" + tags.map(function (t) {
          return "<button class='nxc-chip' data-nxc-trend='" + esc(t) + "'>" +
            esc(t[0] === "#" ? t : "#" + t) + "</button>"; }).join("")
      : "<span class='nxc-note'>Trending fills in as people post with #hashtags.</span>";
  }
  function loadPicks() {
    var el = $("#nxcPickList"); if (!el) return;
    Promise.all([
      db.from("profiles").select("id,display_name,username,interests,account_type")
        .neq("id", me.id).limit(60),
      db.from("groups").select("*").limit(30),
      db.from("group_members").select("group_id").eq("user_id", me.id)
    ]).then(function (rs) {
      var profiles = rs[0].error ? [] : (rs[0].data || []);
      if (rs[0].error && is003Error(rs[0].error)) {
        db003 = false;
        return db.from("profiles").select("id,display_name,username")
          .neq("id", me.id).limit(60).then(function (r2) {
            profiles = r2.data || []; finish(profiles, rs); });
      }
      finish(profiles, rs);
    }).catch(function (e) { fail("Loading picks", e); });
    function finish(profiles, rs) {
      var people = recommendPeople(myProfile,
        profiles.filter(function (p) { return !blocked[p.id]; }),
        following, followers).slice(0, 5);
      var myGroups = {};
      ((rs[2] && rs[2].data) || []).forEach(function (g) {
        myGroups[g.group_id] = 1; });
      var groups = rankSearch((myProfile.interests || []).join(" "),
        (rs[1].data || []).filter(function (g) { return !myGroups[g.id]; }))
        .slice(0, 3);
      if (!groups.length)
        groups = (rs[1].data || []).filter(function (g) {
          return !myGroups[g.id]; }).slice(0, 3);
      el.innerHTML =
        (people.length ? people.map(function (p) {
          var shared = (p.interests || []).filter(function (i) {
            return (myProfile.interests || []).indexOf(i) !== -1; });
          return "<div class='person-row'><div class='who'><b>" +
            esc(p.display_name) + "</b><span>" +
            esc(shared.length ? "Into " + shared.join(", ")
              : (p.username ? "@" + p.username : "NEXT member")) +
            "</span></div>" +
            "<button class='btn btn-brand btn-sm' data-real-follow='" + p.id +
            "'>" + (following[p.id] ? "Following" : "Follow") + "</button>" +
            "<button class='btn btn-ghost btn-sm' data-nx-msg='" + p.id +
            "'>Message</button>" +
            "<button class='btn btn-ghost btn-sm' data-nxc-support='" + p.id +
            "' data-nxc-name='" + esc(p.display_name) + "'>Support</button></div>";
        }).join("") : "<p class='nxc-note'>No other members yet — invite your people and this fills up.</p>") +
        groups.map(function (g) {
          return "<div class='person-row'><div class='who'><b>" + esc(g.name) +
            "</b><span>" + esc(g.description || "Community") + "</span></div>" +
            "<button class='btn btn-brand btn-sm' data-nx-join='" + g.id +
            "'>Join</button></div>";
        }).join("");
    }
  }

  /* ------------------------------------------------ composer audience */
  function injectComposer() {
    var btn = $("#postBtn"); if (!btn || $("#nxAudience")) return;
    var sel = document.createElement("select");
    sel.id = "nxAudience"; sel.setAttribute("aria-label", "Who can see this post");
    sel.style.cssText = "padding:9px;border-radius:10px;margin-right:8px";
    sel.innerHTML = "<option value='public'>🌍 Public</option>" +
      "<option value='followers'>👥 Followers</option>" +
      "<option value='friends'>🤝 Friends only</option>" +
      "<option value='private'>🔒 Only me</option>";
    btn.parentNode.insertBefore(sel, btn);
  }

  /* ------------------------------------------------ profile & privacy */
  function renderProfileAvatar() {
    var head = $("#view-profile .profile-head"); if (!head) return;
    var av = head.querySelector(".avatar");
    if (av && myProfile && myProfile.avatar_url) {
      av.innerHTML = "<img src='" + esc(myProfile.avatar_url) +
        "' alt='Profile picture' style='width:100%;height:100%;object-fit:cover;border-radius:50%'>";
    }
    if (!$("#nxcAvatarBtn")) {
      var b = document.createElement("button");
      b.id = "nxcAvatarBtn"; b.className = "btn btn-brand btn-sm";
      b.setAttribute("data-nxc", "avatar");
      b.textContent = "📷 Change profile picture";
      b.style.marginTop = "10px"; head.appendChild(b);
    }
  }
  function injectProfile() {
    var view = $("#view-profile"); if (!view || $("#nxcProfile")) return;
    var card = document.createElement("div");
    card.className = "card nxc-card"; card.id = "nxcProfile";
    card.innerHTML = "<h3>Profile, privacy & account</h3>" +
      (db003 ? "" : "<p class='nxc-note'>⚠️ Database update 004 not run yet — " +
        "privacy/interests/premium save once it is.</p>") +
      "<div class='nxc-row'><button class='btn btn-ghost btn-sm' " +
      "data-nxc='avatar'>Change profile picture</button>" +
      "<label>Account <select id='nxcAcctType'>" +
      "<option value='personal'>Personal</option>" +
      "<option value='business'>Business</option>" +
      "<option value='creator'>Creator</option></select></label></div>" +
      "<p class='nxc-note'><b>Interests</b> (powers your picks)</p>" +
      "<div class='nxc-chips' id='nxcProfileInterests'></div>" +
      "<div class='nxc-row'><label>Who can see my profile <select id='nxcVis'>" +
      "<option value='public'>Everyone</option>" +
      "<option value='followers'>My followers</option>" +
      "<option value='private'>Only me</option></select></label>" +
      "<label>Who can message me <select id='nxcMsgPriv'>" +
      "<option value='everyone'>Everyone</option>" +
      "<option value='followers'>People I follow</option>" +
      "<option value='friends'>Friends only</option>" +
      "<option value='nobody'>Nobody new</option></select></label>" +
      "<button class='btn btn-brand btn-sm' data-nxc='save-profile-extra'>" +
      "Save profile & privacy</button></div>" +
      "<div id='nxcBlocked'><p class='nxc-note'>Blocked people load here.</p></div>" +
      "<div id='nxcSupporters'></div>";
    var headCard = view.querySelector(".card");
    if (headCard && headCard.nextSibling) view.insertBefore(card, headCard.nextSibling);
    else view.appendChild(card);
    renderProfileAvatar();
    renderInterestChips($("#nxcProfileInterests"), myProfile.interests || []);
    $("#nxcAcctType").value = myProfile.account_type || "personal";
    $("#nxcVis").value = myProfile.profile_visibility || "public";
    $("#nxcMsgPriv").value = myProfile.message_privacy || "everyone";
    loadBlocked(); loadSupporters();
  }
  function loadBlocked() {
    var el = $("#nxcBlocked"); if (!el) return;
    var ids = Object.keys(blocked);
    if (!ids.length) {
      el.innerHTML = "<p class='nxc-note'>You haven't blocked anybody. " +
        "Block from any post's ⋯ menu.</p>"; return;
    }
    db.from("profiles").select("id,display_name").in("id", ids)
      .then(function (r) {
        var names = {};
        (r.data || []).forEach(function (p) { names[p.id] = p.display_name; });
        el.innerHTML = "<p class='nxc-note'><b>Blocked</b></p>" +
          ids.map(function (id) {
            return "<div class='person-row'><div class='who'><b>" +
              esc(names[id] || "NEXT member (private profile)") + "</b></div>" +
              "<button class='btn btn-ghost btn-sm' data-nxc-unblock='" +
              id + "'>Unblock</button></div>"; }).join("");
      });
  }
  function loadSupporters() {
    var el = $("#nxcSupporters"); if (!el || !db003) return;
    db.from("creator_support").select("supporter_id,tier")
      .eq("creator_id", me.id).then(function (r) {
        if (r.error) return;
        el.innerHTML = "<p class='nxc-note'><b>" + (r.data || []).length +
          "</b> supporter(s) on your waitlist. Creator payouts turn on when " +
          "NEXT billing launches — nobody is charged yet.</p>";
      });
  }

  /* ------------------------------------------------ money: premium/creator */
  function injectMoney() {
    var view = $("#view-business"); if (!view || $("#nxcMoney")) return;
    var card = document.createElement("div");
    card.className = "card nxc-card"; card.id = "nxcMoney";
    function tier(plan, name, price, perks) {
      var on = premium[plan];
      return "<div class='nxc-tier'><b>" + name + "</b><div>" + price +
        "</div><p class='nxc-note'>" + perks + "</p>" +
        "<button class='btn " + (on ? "btn-ghost" : "btn-brand") +
        " btn-sm' data-nxc-premium='" + plan + "'>" +
        (on ? "On the waitlist ✓ — tap to leave" : "Join the waitlist") +
        "</button></div>";
    }
    card.innerHTML = "<h3>NEXT Premium & creator money</h3>" +
      "<p class='nxc-note'>Basic NEXT stays free for everybody. These are " +
      "waitlists — <b>no card, no charge</b> until billing launches and " +
      "you say yes. Joining saves your spot for real.</p>" +
      "<div class='nxc-row' style='align-items:stretch'>" +
      tier("premium", "Premium", "$4.99/mo planned",
        "Fewer ads everywhere, profile badge, bigger uploads.") +
      tier("business", "Business", "$14.99/mo planned",
        "Featured listings, ad tools, business insights.") +
      tier("creator", "Creator", "Keep 90% planned",
        "Paid subscriptions from your supporters, channel tools.") +
      "</div><div class='nxc-row'>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='goto-market'>" +
      "Feature a Marketplace listing</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='creator-mode'>" +
      "Switch my account to Creator</button></div>";
    var headCard = view.querySelector(".card");
    if (headCard && headCard.nextSibling) view.insertBefore(card, headCard.nextSibling);
    else view.appendChild(card);
    renderProfileAvatar();
  }

  /* ------------------------------------------------ marketplace featured */
  function injectMarket() {
    var view = $("#view-marketplace"); if (!view || $("#nxcMarket")) return;
    var card = document.createElement("div");
    card.className = "card nxc-card"; card.id = "nxcMarket";
    card.innerHTML = "<h3>⭐ Featured listings</h3><div id='nxcFeatured'>" +
      "Loading…</div><p class='nxc-note'>Featuring is free while NEXT " +
      "grows. Feature your own listing below.</p><div id='nxcMyListings'></div>";
    view.insertBefore(card, view.children[1] || null);
    loadMarketExtra();
  }
  function loadMarketExtra() {
    var f = $("#nxcFeatured"), mine = $("#nxcMyListings");
    if (!f) return;
    db.from("listings").select("*").eq("status", "active")
      .order("created_at", { ascending: false }).limit(100)
      .then(function (r) {
        if (r.error) throw r.error;
        var rows = r.data || [];
        var isFeat = function (l) { return l.featured &&
          (!l.featured_until || new Date(l.featured_until) > new Date()); };
        var feat = rows.filter(isFeat);
        f.innerHTML = feat.length ? feat.map(function (l) {
          return "<div class='person-row'><div class='who'><b>⭐ " +
            esc(l.title) + "</b><span>" +
            (Number(l.price_cents || 0) === 0 ? "Free" : "$" + esc(Number(l.price_cents) / 100)) + " · " +
            esc(l.location || "") + "</span></div>" +
            (l.seller_id === me.id ? "" :
              "<button class='btn btn-ghost btn-sm' data-nx-seller='" +
              l.id + "' data-nx-seller-id='" + l.seller_id +
              "' data-nx-seller-title='" + esc(l.title) +
              "'>Message seller</button>") + "</div>";
        }).join("") : "<p class='nxc-note'>Nothing featured yet — be first.</p>";
        var own = rows.filter(function (l) { return l.seller_id === me.id; });
        mine.innerHTML = own.length ? own.map(function (l) {
          return "<div class='person-row'><div class='who'><b>" +
            esc(l.title) + "</b><span>" +
            (isFeat(l) ? "Featured ⭐" : "Not featured") + "</span></div>" +
            "<button class='btn btn-ghost btn-sm' data-nxc-feature='" + l.id +
            "' data-nxc-on='" + (isFeat(l) ? "1" : "") + "'>" +
            (isFeat(l) ? "Unfeature" : "Feature it") + "</button></div>";
        }).join("") : "<p class='nxc-note'>Your listings show here once you sell something.</p>";
      }).catch(function (e) { fail("Loading featured listings", e); });
  }

  /* ------------------------------------------------ AI assistant (on-device) */
  function injectAI() {
    var view = $("#view-ai"); if (!view || $("#nxcAI")) return;
    var card = document.createElement("div");
    card.className = "card nxc-card"; card.id = "nxcAI";
    card.innerHTML = "<h3>NEXT Assistant</h3><p class='nxc-note'>Runs on " +
      "your phone from your real NEXT data — smart search, picks and " +
      "summaries. No cloud AI, nothing sent anywhere.</p>" +
      "<div class='nxc-row'><button class='btn btn-brand btn-sm' " +
      "data-nxc='ai-summary'>Summarize my feed</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='ai-draft-interests'>" +
      "Draft a post from my interests</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc='refresh-picks'>" +
      "Refresh my picks</button></div><div id='nxcAIOut'></div>";
    var headCard = view.querySelector(".card");
    if (headCard && headCard.nextSibling) view.insertBefore(card, headCard.nextSibling);
    else view.appendChild(card);
    renderProfileAvatar();
  }

  /* ------------------------------------------------ feed prefs + post tools */
  function applyFeedPrefs() {
    var i = 0;
    $$("#feed [data-post]").forEach(function (card) {
      var sponsored = !!card.querySelector(".spon-pill, [data-nx-ad-click]");
      if (sponsored) { card.style.display =
        adVisible(i++, settings.ad_frequency) ? "" : "none"; }
      var post = (typeof POSTS !== "undefined" ? POSTS : [])
        .find(function (p) { return String(p.id) === card.dataset.post; });
      if (post && blocked[post.who]) card.style.display = "none";
      try {
        var hidden = JSON.parse(localStorage.getItem("nxc-hidden") || "[]");
        if (hidden.indexOf(card.dataset.post) !== -1)
          card.style.display = "none";
      } catch (e) {}
    });
    var suggest = $("#suggestList");
    if (suggest) {
      var cardEl = suggest.closest(".card, .rail-card");
      if (cardEl) cardEl.style.display =
        settings.show_suggested === false ? "none" : "";
    }
  }
  function decoratePosts() {
    $$("#feed [data-post], #profileFeed [data-post]").forEach(function (card) {
      if (card.dataset.nxcMenu) return;
      card.dataset.nxcMenu = "1"; card.classList.add("nxc-postwrap");
      var b = document.createElement("button");
      b.className = "btn btn-ghost btn-sm nxc-menu"; b.textContent = "⋯";
      b.setAttribute("aria-label", "Post options");
      b.dataset.nxcPostMenu = card.dataset.post;
      card.appendChild(b);
    });
    applyFeedPrefs();
  }
  function postMenu(postId) {
    var post = (typeof POSTS !== "undefined" ? POSTS : [])
      .find(function (p) { return String(p.id) === String(postId); });
    if (!post) return;
    var own = post.who === "me";
    var old = $("#nxcMenuBox"); if (old) old.remove();
    var box = document.createElement("div");
    box.id = "nxcMenuBox"; box.className = "card nxc-card";
    box.style.cssText = "position:fixed;left:16px;right:16px;bottom:84px;" +
      "z-index:140;max-width:460px;margin:auto";
    box.innerHTML = "<h3>Post options</h3><div class='nxc-row'>" +
      (own
        ? "<button class='btn btn-ghost btn-sm' data-nxc-edit-post='" + postId +
          "'>Edit post</button><button class='btn btn-ghost btn-sm' " +
          "data-nxc-delete-post='" + postId + "'>Delete post</button>"
        : "<button class='btn btn-ghost btn-sm' data-nxc-report='" + postId +
          "'>Report</button><button class='btn btn-ghost btn-sm' " +
          "data-nxc-block='" + esc(post.who) + "'>Block author</button>") +
      "<button class='btn btn-ghost btn-sm' data-nxc-hide='" + postId +
      "'>Hide this post</button>" +
      "<button class='btn btn-ghost btn-sm' data-nxc-save-playlist='" + postId +
      "'>Save to playlist</button>" +
      "<button class='btn btn-brand btn-sm' data-nxc='close-menu'>Close</button></div>";
    document.body.appendChild(box);
  }

  /* ------------------------------------------------ actions */
  document.addEventListener("click", function (e) {
    if (!me) return;
    var t;
    if ((t = e.target.closest("[data-nxc-interest]"))) {
      t.classList.toggle("on"); return; }
    if ((t = e.target.closest("[data-nxc-trend]"))) {
      var input = $("#searchInput");
      if (input) { input.value = t.dataset.nxcTrend;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus(); }
      return; }
    if ((t = e.target.closest("[data-nxc-post-menu]"))) {
      postMenu(t.dataset.nxcPostMenu); return; }
    if ((t = e.target.closest("[data-nxc-hide]"))) {
      try { var h = JSON.parse(localStorage.getItem("nxc-hidden") || "[]");
        h.push(t.dataset.nxcHide);
        localStorage.setItem("nxc-hidden", JSON.stringify(h)); } catch (err) {}
      var box = $("#nxcMenuBox"); if (box) box.remove();
      applyFeedPrefs(); toast("Hidden. You won't see that post again."); return; }
    if ((t = e.target.closest("[data-nxc-report]"))) {
      var reason = prompt("Why are you reporting this post?");
      if (!reason) return;
      db.from("reports").insert({ reporter_id: me.id,
        post_id: t.dataset.nxcReport, reason: reason.slice(0, 500) })
        .then(function (r) { if (r.error) fail("Reporting", r.error);
          else toast("Reported. Thanks for keeping NEXT clean."); });
      var b2 = $("#nxcMenuBox"); if (b2) b2.remove(); return; }
    if ((t = e.target.closest("[data-nxc-block]"))) {
      var target = t.dataset.nxcBlock;
      if (!confirm("Block this person? They won't see your posts and you " +
                   "won't see theirs.")) return;
      db.from("blocks").insert({ blocker_id: me.id, blocked_id: target })
        .then(function (r) { if (r.error) fail("Blocking", r.error);
          else { blocked[target] = 1; applyFeedPrefs(); loadBlocked();
            toast("Blocked."); } });
      var b3 = $("#nxcMenuBox"); if (b3) b3.remove(); return; }
    if ((t = e.target.closest("[data-nxc-unblock]"))) {
      db.from("blocks").delete().eq("blocker_id", me.id)
        .eq("blocked_id", t.dataset.nxcUnblock)
        .then(function (r) { if (r.error) fail("Unblocking", r.error);
          else { delete blocked[t.dataset.nxcUnblock]; loadBlocked();
            toast("Unblocked."); } });
      return; }
    if ((t = e.target.closest("[data-nxc-delete-post]"))) {
      if (!confirm("Delete this post for everybody?")) return;
      db.from("posts").update({ deleted_at: new Date().toISOString() })
        .eq("id", t.dataset.nxcDeletePost).eq("author_id", me.id)
        .then(function (r) { if (r.error) fail("Deleting post", r.error);
          else { toast("Post deleted.");
            var card = $("[data-post='" + t.dataset.nxcDeletePost + "']");
            if (card) card.remove(); } });
      var b4 = $("#nxcMenuBox"); if (b4) b4.remove(); return; }
    if ((t = e.target.closest("[data-nxc-edit-post]"))) {
      var post = (typeof POSTS !== "undefined" ? POSTS : [])
        .find(function (p) { return String(p.id) === t.dataset.nxcEditPost; });
      var text = prompt("Edit your post:", post ? post.text : "");
      if (!text || !text.trim()) return;
      db.from("posts").update({ body: text.trim().slice(0, 2000) })
        .eq("id", t.dataset.nxcEditPost).eq("author_id", me.id)
        .then(function (r) { if (r.error) fail("Editing post", r.error);
          else toast("Post updated — reload to see it."); });
      var b5 = $("#nxcMenuBox"); if (b5) b5.remove(); return; }
    if ((t = e.target.closest("[data-nxc-premium]"))) {
      var plan = t.dataset.nxcPremium;
      var q = premium[plan]
        ? db.from("premium_interest").delete()
            .eq("user_id", me.id).eq("plan", plan)
        : db.from("premium_interest").insert({ user_id: me.id, plan: plan });
      q.then(function (r) { if (r.error) fail("Waitlist", r.error);
        else { premium[plan] = premium[plan] ? 0 : 1;
          toast(premium[plan]
            ? "You're on the " + plan + " waitlist. No charge."
            : "Left the " + plan + " waitlist.");
          var old = $("#nxcMoney"); if (old) old.remove(); injectMoney(); } });
      return; }
    if ((t = e.target.closest("[data-nxc-support]"))) {
      var cid = t.dataset.nxcSupport, cname = t.dataset.nxcName || "creator";
      var tier = prompt("Support " + cname + " — type supporter, fan or " +
        "superfan. Waitlist only, no charge yet.", "supporter");
      if (!tier) return;
      tier = tier.toLowerCase().trim();
      if (["supporter", "fan", "superfan"].indexOf(tier) === -1)
        tier = "supporter";
      db.from("creator_support").upsert({ supporter_id: me.id,
        creator_id: cid, tier: tier })
        .then(function (r) { if (r.error) fail("Supporting creator", r.error);
          else toast("You're on " + cname + "'s supporter waitlist (" +
                     tier + "). No charge."); });
      return; }
    if ((t = e.target.closest("[data-nxc-feature]"))) {
      var on = t.dataset.nxcOn === "1";
      db.from("listings").update({ featured: !on,
        featured_until: on ? null
          : new Date(Date.now() + 7 * 864e5).toISOString() })
        .eq("id", t.dataset.nxcFeature).eq("seller_id", me.id)
        .then(function (r) { if (r.error) fail("Featuring listing", r.error);
          else { toast(on ? "Unfeatured." : "Featured ⭐ for 7 days, free.");
            loadMarketExtra(); } });
      return; }
    if ((t = e.target.closest("[data-nxc-save-playlist]"))) {
      if (window.NEXT_PLATFORMS && window.NEXT_PLATFORMS.saveToPlaylist)
        window.NEXT_PLATFORMS.saveToPlaylist(t.dataset.nxcSavePlaylist);
      else toast("Playlists need database update 004.");
      var b6 = $("#nxcMenuBox"); if (b6) b6.remove(); return; }

    var act = e.target.closest("[data-nxc]");
    if (!act) return;
    var a = act.dataset.nxc;
    if (a === "save-interests") {
      var picked = pickedInterests($("#nxcOnboard"));
      saveProfile({ interests: picked }, "Interests saved — picks updated.")
        .then(function (ok) { if (ok) {
          $("#nxcOnboard").style.display = "none";
          renderInterestChips($("#nxcProfileInterests"), picked);
          loadPicks(); } });
    } else if (a === "skip-onboard") {
      try { localStorage.setItem("nxc-onboard-skip", "1"); } catch (err) {}
      $("#nxcOnboard").style.display = "none";
      toast("Skipped — set interests anytime on your profile.");
    } else if (a === "invite") {
      copyText("Join me on NEXT — free social, video, marketplace and " +
        "face-to-face calls: " + location.origin + location.pathname,
        "Invite copied — send it to your people.");
    } else if (a === "refresh-picks") { loadPicks(); loadTrending();
      toast("Picks refreshed from real NEXT data.");
    } else if (a === "snap") {
      if (window.NEXT_PLATFORMS && window.NEXT_PLATFORMS.quickSnap)
        window.NEXT_PLATFORMS.quickSnap();
      else toast("Camera needs a secure page — use Photo in the composer.");
    } else if (a === "avatar") {
      var input = document.createElement("input");
      input.type = "file"; input.accept = "image/*";
      input.style.position = "fixed"; input.style.left = "-9999px";
      document.body.appendChild(input);
      input.oncancel = function () { input.remove();
        toast("No picture picked — tap Change profile picture to try again."); };
      input.onchange = function () { input.remove();
        var f = input.files[0]; if (!f) return;
        var ext = (f.name.split(".").pop() || "jpg").toLowerCase()
          .replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
        var path = me.id + "/avatar-" + Date.now() + "." + ext;
        toast("Uploading profile picture…");
        db.storage.from("next-media").upload(path, f,
          { contentType: f.type || "image/jpeg" })
          .then(function (r) { if (r.error) throw r.error;
            var url = db.storage.from("next-media")
              .getPublicUrl(path).data.publicUrl;
            myProfile.avatar_url = url; renderProfileAvatar();
            return saveProfile({ avatar_url: url },
              "Profile picture saved."); })
          .catch(function (err) { fail("Uploading picture", err); });
      };
      input.click();
    } else if (a === "save-profile-extra") {
      saveProfile({
        interests: pickedInterests($("#nxcProfile")),
        account_type: $("#nxcAcctType").value,
        profile_visibility: $("#nxcVis").value,
        message_privacy: $("#nxcMsgPriv").value
      }, "Profile & privacy saved.").then(function (ok) {
        if (ok) loadPicks(); });
    } else if (a === "goto-market") {
      if (typeof showView === "function") showView("marketplace");
      loadMarketExtra();
    } else if (a === "creator-mode") {
      saveProfile({ account_type: "creator" },
        "You're a Creator account now.").then(function () {
          var sel = $("#nxcAcctType"); if (sel) sel.value = "creator"; });
    } else if (a === "ai-summary") {
      var posts = (typeof POSTS !== "undefined" ? POSTS : []).slice(0, 12);
      var out = $("#nxcAIOut");
      out.innerHTML = posts.length
        ? "<p class='nxc-note'><b>Your feed right now:</b></p>" +
          posts.slice(0, 5).map(function (p) {
            return "<p class='nxc-note'>• " + esc(String(p.text).slice(0, 140)) +
              " (" + (p.likes || 0) + " likes)</p>"; }).join("") +
          "<p class='nxc-note'>Trending: " +
          esc(trendingTags(posts).join(" ") || "nothing yet") + "</p>"
        : "<p class='nxc-note'>Your feed is empty — post something or follow people.</p>";
    } else if (a === "ai-draft-interests") {
      var ints = myProfile.interests || [];
      var box = $("#composerText");
      if (box) { box.value = ints.length
          ? "Real talk about " + ints[0].toLowerCase() +
            " — who's with me? #" + ints[0].replace(/[^a-z0-9]/gi, "")
          : "First post on NEXT — say hello to everybody.";
        if (typeof showView === "function") showView("home");
        box.focus(); box.dispatchEvent(new Event("input", { bubbles: true }));
        toast("Draft in the composer — edit it, then Post."); }
    } else if (a === "close-menu") {
      var bx = $("#nxcMenuBox"); if (bx) bx.remove();
    }
  });

  /* Message-privacy gate used by next-live.js before opening a new DM. */
  window.NEXT_MESSAGE_GATE = function (targetId) {
    if (!targetId || blocked[targetId]) {
      toast("You can't message this person."); return Promise.resolve(false); }
    return Promise.all([
      db.from("profiles").select("message_privacy,display_name")
        .eq("id", targetId).maybeSingle(),
      db.from("follows").select("follower_id")
        .or("and(follower_id.eq." + me.id + ",followee_id.eq." + targetId + ")," +
            "and(follower_id.eq." + targetId + ",followee_id.eq." + me.id + ")"),
      db.from("blocks").select("blocker_id")
        .or("and(blocker_id.eq." + me.id + ",blocked_id.eq." + targetId + ")," +
            "and(blocker_id.eq." + targetId + ",blocked_id.eq." + me.id + ")")
        .limit(1)
    ]).then(function (rs) {
      var r = rs[0], b = rs[2];
      var fl = (rs[1] && rs[1].data) || [];
      following[targetId] = fl.some(function (x) {
        return x.follower_id === me.id; }) ? 1 : undefined;
      if (!following[targetId]) delete following[targetId];
      followers[targetId] = fl.some(function (x) {
        return x.follower_id === targetId; }) ? 1 : undefined;
      if (!followers[targetId]) delete followers[targetId];
      if (r.error || !r.data || b.error) {
        toast("Couldn't verify message privacy — try again.");
        return false; }
      if (b.data && b.data.length) {
        toast("You can't message this person."); return false; }
      var ok = canMessage(r.data.message_privacy,
        !!following[targetId], !!followers[targetId]);
      if (!ok) toast(r.data.display_name +
        " only takes messages from " +
        (r.data.message_privacy === "nobody" ? "nobody new"
          : r.data.message_privacy) + ".");
      return ok;
    }).catch(function () {
      toast("Couldn't verify message privacy — try again."); return false; });
  };
  /* Ranked search used by next-live.js realSearch. */
  window.NEXT_RANK_SEARCH = rankSearch;

  function boot(user) {
    if (booted && me && me.id === user.id) return;
    if (!window.NEXT || !window.NEXT.db) return;
    db = window.NEXT.db; me = user; booted = true;
    try { var saved = JSON.parse(localStorage.getItem("nxc-settings") || "null");
      if (saved) settings = Object.assign(settings, saved); } catch (e) {}
    loadAll().then(function () {
      injectHome(); injectComposer(); injectProfile();
      injectMoney(); injectMarket(); injectAI();
      decoratePosts();
      ["#feed", "#profileFeed"].forEach(function (sel) {
        var el = $(sel);
        if (el) new MutationObserver(function () { decoratePosts(); })
          .observe(el, { childList: true }); });
      // honor saved default feed mode
      if (settings.feed_mode && settings.feed_mode !== "foryou") {
        var tab = $("[data-mode='" + settings.feed_mode + "']");
        if (tab) tab.click();
      }
      $$("[data-mode]").forEach(function (tab) {
        tab.addEventListener("click", function () {
          settings.feed_mode = tab.dataset.mode;
          if (db003) db.from("user_settings").upsert(
            Object.assign({}, settings, { user_id: me.id })).then(function () {});
          setTimeout(applyFeedPrefs, 350);
        });
      });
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
