// Chat apps read the page's first bytes to show a card for a link, and they don't run the site's code.
const READS_PREVIEWS = /facebookexternalhit|facebot|twitterbot|discordbot|slackbot|telegrambot|whatsapp|line-poker|linespider|linkedinbot|skypeuripreview|googlebot|bingbot|applebot/i;

export const wantsPreview = (request) => READS_PREVIEWS.test(request.headers.get("user-agent") ?? "");

const dayOf = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function previewOf(event, origin) {
  const about = [dayOf(event.startDate), event.startTime, event.location].filter(Boolean).join(", ");
  return {
    "og:title": event.title,
    "og:description": about,
    "og:url": `${origin}/event/${event.id}`,
    // Without a picture of its own, the site's picture stays.
    ...(event.image && { "og:image": new URL(event.image, origin).href, "og:image:width": null, "og:image:height": null }),
    description: about,
  };
}

export function withPreview(page, tags) {
  const set = (tag) => {
    const name = tag.getAttribute("property") ?? tag.getAttribute("name");
    if (!(name in tags)) return;
    if (tags[name] === null) tag.remove();
    else tag.setAttribute("content", tags[name]);
  };
  return new HTMLRewriter()
    .on("meta", { element: set })
    .on("title", { element: (title) => void title.setInnerContent(tags["og:title"]) })
    .transform(page);
}
