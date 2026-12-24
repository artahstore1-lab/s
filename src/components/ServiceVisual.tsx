import React, { useState } from 'react';
import { QrCode, ScanLine, ShieldCheck, Smartphone, Sparkles, Tag, Users } from 'lucide-react';
import { safeImageUrl } from '../lib/safeUrl';

interface ServiceVisualProps {
  imageUrl?: string;
  alt: string;
  slug?: string;
  tier?: 'basic' | 'gold' | 'vip' | 'custom';
  className?: string;
}

export const ServiceVisual: React.FC<ServiceVisualProps> = ({
  imageUrl,
  alt,
  slug = '',
  tier,
  className = 'aspect-[4/3]',
}) => {
  const [imgError, setImgError] = useState(false);
  const safeUrl = safeImageUrl(imageUrl);

  if (safeUrl && !imgError) {
    return (
      <div className={`relative overflow-hidden bg-[#F4EFF9] ${className}`}>
        <img
          src={safeUrl}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const pickIcon = () => {
    if (slug.includes('device') || slug.includes('inspection')) return ScanLine;
    if (slug.includes('qr')) return QrCode;
    if (slug.includes('sticker')) return Tag;
    if (slug.includes('phone') || slug.includes('pouch')) return Smartphone;
    if (slug.includes('usher') || slug.includes('event')) return Sparkles;
    if (slug.includes('inspector') || slug.includes('zaffa')) return Users;
    return ShieldCheck;
  };

  const Icon = pickIcon();
  const isGold = tier === 'gold';
  const isVip = tier === 'vip';

  return (
    <div
      className={`relative overflow-hidden flex flex-col items-center justify-center p-6 text-center ${className} ${
        isVip
          ? 'bg-gradient-to-br from-[#2B1D42] via-[#452D69] to-[#6D4C9E] text-white'
          : isGold
            ? 'bg-gradient-to-br from-[#FAF6EC] via-[#F4EFF9] to-[#F3E9D2] text-[#1E162B]'
            : 'bg-gradient-to-br from-[#F8F5FC] via-[#F4EFF9] to-[#EDE5F7] text-[#1E162B]'
      }`}
    >
      <div
        className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-3 border ${
          isVip
            ? 'bg-white/10 border-[#D4AF63]/40 text-[#D4AF63]'
            : isGold
              ? 'bg-white border-[#C49A45]/40 text-[#A67F31]'
              : 'bg-white border-[#D4C2EB] text-[#6D4C9E]'
        }`}
      >
        <Icon className="w-8 h-8 stroke-[1.5]" />
      </div>
      <span
        className={`text-xs font-medium tracking-wide ${
          isVip ? 'text-[#E9DFF5]' : 'text-[#6D4C9E]'
        }`}
      >
        ارتاح · ERTAH
      </span>
    </div>
  );
};
