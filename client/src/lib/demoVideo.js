// The demo video on the front page. Paste its YouTube or Google Drive link here.
// While this is empty, the Demo button opens the test accounts on the log-in page.
export const DEMO_VIDEO = 'https://drive.google.com/file/d/1kAovIHADCoEOL-Sj9GG6OQCUp1PVO9Wg/view';

// The address that plays the video inside our page, or null for a link we cannot play.
export function playerFor(link) {
  const youtube = link.match(/^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  // youtube-nocookie sets no tracking cookies until the video is played
  if (youtube) return `https://www.youtube-nocookie.com/embed/${youtube[1]}?autoplay=1&rel=0`;
  const drive = link.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/);
  return drive ? `https://drive.google.com/file/d/${drive[1]}/preview` : null;
}
