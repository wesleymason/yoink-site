// Google Analytics 4 and the Google Ads tag for yoinkparty.com. The IDs live here, so every page
// shares them. Nothing loads until the Measurement ID is filled in.
(function () {
  var ID = "G-TB05FKLE21";
  // Google Ads: the account's tag, and the conversion a search ad is measured by (an App Store tap).
  var ADS_ID = "AW-18612210795";
  var ADS_CONVERSION = "AW-18612210795/_DRSCP_Tu8cdEOuY_6pF";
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
  // the page is reported without its fragment, to Analytics and to Ads alike.
  var PAGE = location.origin + location.pathname + location.search;
  gtag("config", ID, { page_location: PAGE });
  // One Google tag serves both: this adds Google Ads as a second destination, which is what
  // remembers that a visitor came from an ad click.
  gtag("config", ADS_ID, { page_location: PAGE });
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
  // App Store taps count as the site's conversion, like the Pinterest lead. Google Ads gets the
  // same tap as its conversion; it only counts it for a visitor who came from one of its ads.
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest('a[href*="apps.apple.com"]');
    if (!a) return;
    if (fromGoogleAd) a.href = AD_LINK;
    gtag("event", "app_store_tap", { page: location.pathname, from_ad: fromGoogleAd ? "google" : "none" });
    gtag("event", "conversion", { send_to: ADS_CONVERSION, page_location: PAGE });
  });
})();
