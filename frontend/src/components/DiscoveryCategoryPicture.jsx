import React, { useState } from 'react';
import { PUBLIC_PLACEHOLDER_URL } from '../utils/imageFallbackCore';

/**
 * Narrowly scoped responsive <picture> renderer exclusively for the Homepage
 * Discovery category cards. Serves self-hosted AVIF -> WebP -> JPEG variants
 * with neutral SVG placeholder fallback on genuine load failure.
 */
export default function DiscoveryCategoryPicture({
  responsiveImages,
  alt = '',
  className,
  loading = 'lazy',
  decoding = 'async',
  fetchPriority
}) {
  const [failed, setFailed] = useState(false);

  if (!responsiveImages || failed) {
    return (
      <img
        src={PUBLIC_PLACEHOLDER_URL}
        alt={alt}
        width={720}
        height={1080}
        className={className}
        loading={loading}
        decoding={decoding}
        data-image-tier="placeholder"
        data-fallback="true"
      />
    );
  }

  return (
    <picture style={{ display: 'contents' }}>
      <source
        type="image/avif"
        srcSet={responsiveImages.avifSrcSet}
        sizes={responsiveImages.sizes}
      />
      <source
        type="image/webp"
        srcSet={responsiveImages.webpSrcSet}
        sizes={responsiveImages.sizes}
      />
      <img
        src={responsiveImages.fallbackSrc}
        srcSet={responsiveImages.jpgSrcSet}
        sizes={responsiveImages.sizes}
        alt={alt}
        width={720}
        height={1080}
        className={className}
        loading={loading}
        decoding={decoding}
        fetchpriority={fetchPriority}
        data-image-tier="local-responsive"
        onError={() => setFailed(true)}
      />
    </picture>
  );
}
