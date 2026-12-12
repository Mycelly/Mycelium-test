// Readable names for well-known iOS bundle IDs. Unknown IDs are shown as they are.
const NAMES: Record<string, string> = {
  'com.burbn.instagram': 'Instagram',
  'com.facebook.Facebook': 'Facebook',
  'com.facebook.Messenger': 'Messenger',
  'net.whatsapp.WhatsApp': 'WhatsApp',
  'com.burbn.barcelona': 'Threads',
  'com.zhiliaoapp.musically': 'TikTok',
  'com.atebits.Tweetie2': 'X',
  'com.toyopagroup.picaboo': 'Snapchat',
  'com.linkedin.LinkedIn': 'LinkedIn',
  'pinterest': 'Pinterest',
  'com.reddit.Reddit': 'Reddit',
  'ph.telegra.Telegraph': 'Telegram',
  'org.whispersystems.signal': 'Signal',
  'com.viber': 'Viber',
  'com.hammerandchisel.discord': 'Discord',
  'com.google.ios.youtube': 'YouTube',
  'com.google.chrome.ios': 'Chrome',
  'com.google.Gmail': 'Gmail',
  'com.google.Maps': 'Google Maps',
  'com.google.GoogleMobile': 'Google',
  'com.google.photos': 'Google Photos',
  'com.google.Drive': 'Google Drive',
  'com.spotify.client': 'Spotify',
  'com.netflix.Netflix': 'Netflix',
  'com.amazon.Amazon': 'Amazon',
  'com.ubercab.UberClient': 'Uber',
  'com.ubercab.UberEats': 'Uber Eats',
  'ee.mtakso.client': 'Bolt',
  'com.airbnb.app': 'Airbnb',
  'com.duolingo.DuolingoMobile': 'Duolingo',
  'com.microsoft.Office.Outlook': 'Outlook',
  'com.microsoft.skype.teams': 'Teams',
  'us.zoom.videomeetings': 'Zoom',
  'com.openai.chat': 'ChatGPT',
  'com.anthropic.claude': 'Claude',
  'com.shazam.Shazam': 'Shazam',
  'com.tinyspeck.chatlyio': 'Slack',
  'com.apple.mobilesafari': 'Safari',
  'com.apple.MobileSMS': 'Messages',
  'com.apple.mobilemail': 'Mail',
  'com.apple.news': 'Apple News',
  'com.apple.weather': 'Weather',
  'com.apple.AppStore': 'App Store',
  'host.exp.Exponent': 'Expo Go',
};

/** Well-known apps to pick from, by name. */
export const KNOWN_APPS = Object.keys(NAMES);

/** Apps the user typed in because they are not on the list: "name:Bolt Food". */
const TYPED = 'name:';
export const typedApp = (name: string) => TYPED + name.trim();
export const isTypedApp = (id: string) => id.startsWith(TYPED);

export const appName = (bundleId: string): string | null => (isTypedApp(bundleId) ? bundleId.slice(TYPED.length) : NAMES[bundleId] ?? null);
