(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Download buttons: the visitor's own system gets the big button.
  var uaPlatform = navigator.userAgentData && navigator.userAgentData.platform;
  var isMac = uaPlatform ? /mac/i.test(uaPlatform) : /Macintosh|Mac OS X/.test(navigator.userAgent) && !/iPhone|iPad/.test(navigator.userAgent);
  if (isMac) {
    document.getElementById("dl-win").hidden = true;
    document.getElementById("dl-mac-small").hidden = true;
    document.getElementById("dl-mac").hidden = false;
    document.getElementById("dl-win-small").hidden = false;
  }

  // Hero video and sound
  var hero = document.getElementById("hero-video");
  var sound = document.getElementById("sound");

  if (reduce) {
    hero.pause();
    hero.removeAttribute("autoplay");
  }

  sound.addEventListener("click", function () {
    var on = hero.muted;
    hero.muted = !on;
    sound.setAttribute("aria-pressed", on ? "true" : "false");
    sound.setAttribute("aria-label", on ? "Turn sound off" : "Turn sound on");
    if (on && hero.paused && !reduce) hero.play();
  });

  // Tutorial: full screen with sound, closes on the X button or Esc.
  var tut = document.getElementById("tutorial");
  var tutVideo = document.getElementById("tut-video");
  var heroWasPlaying = false;

  function openTutorial() {
    if (!tutVideo.getAttribute("src")) tutVideo.src = tutVideo.getAttribute("data-src");
    heroWasPlaying = !hero.paused;
    hero.pause();
    if (tut.showModal) tut.showModal(); else tut.setAttribute("open", "");
    tutVideo.currentTime = 0;
    tutVideo.muted = false;
    var p = tutVideo.play();
    if (p && p.catch) p.catch(function () {});
    document.getElementById("tut-close").focus();
  }

  function closeTutorial() {
    if (tut.open && tut.close) { tut.close(); return; }
    tut.removeAttribute("open");
    tut.dispatchEvent(new Event("close"));
  }

  document.getElementById("tut-open").addEventListener("click", openTutorial);
  document.getElementById("tut-close").addEventListener("click", closeTutorial);
  tut.addEventListener("close", function () {
    tutVideo.pause();
    if (heroWasPlaying) hero.play();
    document.getElementById("tut-open").focus();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && tut.hasAttribute("open")) closeTutorial();
  });

  // Feature loops play only while on screen
  var loops = document.querySelectorAll(".lazy-video");
  if (reduce || !("IntersectionObserver" in window)) return;

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var v = e.target;
      if (e.isIntersecting) {
        if (v.preload === "none") v.preload = "auto";
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      } else {
        v.pause();
      }
    });
  }, { rootMargin: "200px 0px", threshold: 0.25 });

  loops.forEach(function (v) { io.observe(v); });
})();
