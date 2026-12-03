// Google Analytics 4 for yoinkparty.com. The Measurement ID lives here, so every page shares it.
// Nothing loads until it's filled in.
(function () {
  var ID = "G-TB05FKLE21";
  if (ID.indexOf("XXXX") !== -1) return;
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  window.gtag = gtag;
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
  document.head.appendChild(s);
  gtag("js", new Date());
  // The invite page keeps the party's details in the URL fragment. That never goes to Google:
  // the page is reported without its fragment.
  gtag("config", ID, { page_location: location.origin + location.pathname + location.search });
  // Visitors who arrive from a Google search ad get App Store links that carry an App Store
  // campaign label, so App Store Connect can count the downloads those ads led to. Google adds
  // gclid / gbraid / wbraid to ad clicks by itself; utm_source=google&utm_medium=cpc works too.
  // Nothing is stored: only the page the ad landed on is tagged.
  var AD_LINK = "https://apps.apple.com/app/apple-store/id6825079399?pt=6356800&ct=google-search&mt=8";
  var q = new URLSearchParams(location.search);
  var fromGoogleAd = q.has("gclid") || q.has("gbraid") || q.has("wbraid") ||
    (q.get("utm_source") === "google" && q.get("utm_medium") === "cpc");
  function tagStoreLinks() {
    var links = document.querySelectorAll('a[href*="apps.apple.com"]');
    for (var i = 0; i < links.length; i++) links[i].href = AD_LINK;
  }
  if (fromGoogleAd) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tagStoreLinks);
    else tagStoreLinks();
  }
  // App Store taps count as the site's conversion, like the Pinterest lead.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href*="apps.apple.com"]');
    if (!a) return;
    if (fromGoogleAd) a.href = AD_LINK;
    gtag("event", "app_store_tap", { page: location.pathname, from_ad: fromGoogleAd ? "google" : "none" });
  });
})();
