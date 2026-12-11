// Paste the YouTube embed link here once the pitch is uploaded,
// e.g. 'https://www.youtube.com/embed/VIDEO_ID'. Empty = "coming soon" placeholder.
const PITCH_URL = '';

if (PITCH_URL) {
  const frame = document.getElementById('pitchFrame');
  frame.src = PITCH_URL;
  frame.classList.remove('hidden');
  document.getElementById('pitchPlaceholder').classList.add('hidden');
}
