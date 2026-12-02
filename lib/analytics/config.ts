/**
 * Optional Meta Pixel and GA4.
 *
 * Both stay off unless the matching public env var is set to a real id.
 * Anything else — missing, empty, or a value that is not an id — is ignored.
 * The site then loads no third-party script. Ids are checked again before
 * they are placed in a script, so a bad value cannot be interpolated into one
 * and cannot fail boot.
 */

export const META_PIXEL_ID_PATTERN = /^\d{5,20}$/;
/** GA4 measurement ids look like G-1A2B3C4D5E. */
export const GA_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,32}$/;

export function validMetaPixelId(value: string | undefined | null): string | null {
  if (!value || !META_PIXEL_ID_PATTERN.test(value)) return null;
  return value;
}

export function validGaMeasurementId(value: string | undefined | null): string | null {
  if (!value || !GA_MEASUREMENT_ID_PATTERN.test(value)) return null;
  return value;
}

type AnalyticsEnv = {
  NEXT_PUBLIC_META_PIXEL_ID?: string;
  NEXT_PUBLIC_GA_MEASUREMENT_ID?: string;
};

/** True only when at least one analytics id is usable. */
export function signupAnalyticsEnabled(env?: AnalyticsEnv): boolean {
  const source = env ?? {
    NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID,
    NEXT_PUBLIC_GA_MEASUREMENT_ID: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
  };
  return (
    validMetaPixelId(source.NEXT_PUBLIC_META_PIXEL_ID) !== null ||
    validGaMeasurementId(source.NEXT_PUBLIC_GA_MEASUREMENT_ID) !== null
  );
}

/**
 * Meta's standard snippet: defines fbq immediately, loads fbevents.js
 * asynchronously, and records the first PageView. Later calls queue until
 * that file arrives.
 */
export function metaPixelSnippet(pixelId: string): string | null {
  const id = validMetaPixelId(pixelId);
  if (!id) return null;
  return `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${id}');fbq('track','PageView');`;
}

export function metaPixelNoscriptSrc(pixelId: string): string | null {
  const id = validMetaPixelId(pixelId);
  if (!id) return null;
  return `https://www.facebook.com/tr?id=${id}&ev=PageView&noscript=1`;
}

/** Defines gtag immediately so sign_up can queue before gtag.js downloads. */
export function gaSnippet(measurementId: string): string | null {
  const id = validGaMeasurementId(measurementId);
  if (!id) return null;
  return `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config','${id}');`;
}

export function gaScriptSrc(measurementId: string): string | null {
  const id = validGaMeasurementId(measurementId);
  if (!id) return null;
  return `https://www.googletagmanager.com/gtag/js?id=${id}`;
}
