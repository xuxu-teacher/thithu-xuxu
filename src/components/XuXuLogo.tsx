import { useId } from 'react'

interface Props {
  size?: number
  className?: string
}

/**
 * Logo "Cô giáo Xu Xu": tóc bob ngang vai, mái thưa, kẹp tóc, áo cổ lá sen
 * xanh bạc hà, trong khung vuông bo góc nền trắng. Dùng ở mọi trang.
 */
export default function XuXuLogo({ size = 40, className }: Props) {
  const clip = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <clipPath id={clip}><rect x="1" y="1" width="98" height="98" rx="28" /></clipPath>
      <rect x="1" y="1" width="98" height="98" rx="28" fill="#FFFFFF" />
      <g clipPath={`url(#${clip})`} strokeLinecap="round" strokeLinejoin="round">
        {/* Tóc phía sau: bob ngang vai, đuôi tóc cụp vào */}
        <path d="M50 11 C31 11 21 25 21 44 C21 52 19.5 56 17 61 C13.5 69 19 77.5 28.5 77.5 L71.5 77.5 C81 77.5 86.5 69 83 61 C80.5 56 79 52 79 44 C79 25 69 11 50 11 Z" fill="#35464F" stroke="#24323A" strokeWidth="1.4" />
        {/* Cổ */}
        <path d="M43 66 H57 V80 C57 86 43 86 43 80 Z" fill="#F6C6A8" />
        {/* Áo xanh bạc hà */}
        <path d="M21 102 C21 87 29 79.5 42 78 C44 84 56 84 58 78 C71 79.5 79 87 79 102 Z" fill="#A5E8CC" stroke="#24323A" strokeWidth="1.4" />
        {/* Cổ lá sen viền trắng */}
        <path d="M42.5 76.5 C36.5 77.5 33 81 32.5 85.5 C35 91.5 46 92 50 85.5 C46 84 43 80.5 42.5 76.5 Z" fill="#FFFFFF" stroke="#24323A" strokeWidth="1.2" />
        <path d="M57.5 76.5 C63.5 77.5 67 81 67.5 85.5 C65 91.5 54 92 50 85.5 C54 84 57 80.5 57.5 76.5 Z" fill="#FFFFFF" stroke="#24323A" strokeWidth="1.2" />
        {/* Tai và khuôn mặt */}
        <circle cx="26.5" cy="51.5" r="4.2" fill="#FBD5BC" />
        <circle cx="73.5" cy="51.5" r="4.2" fill="#FBD5BC" />
        <path d="M27 44 C27 29 36 24 50 24 C64 24 73 29 73 44 C73 61 62.5 72 50 72 C37.5 72 27 61 27 44 Z" fill="#FFE0CB" />
        {/* Má hồng */}
        <ellipse cx="35.3" cy="60" rx="3.7" ry="2.4" fill="#F9A8A8" opacity="0.55" />
        <ellipse cx="64.7" cy="60" rx="3.7" ry="2.4" fill="#F9A8A8" opacity="0.55" />
        {/* Lông mày */}
        <path d="M36.3 45.6 C38 44.2 41 43.8 43.6 44.8" stroke="#35464F" strokeWidth="1.2" fill="none" />
        <path d="M63.7 45.6 C62 44.2 59 43.8 56.4 44.8" stroke="#35464F" strokeWidth="1.2" fill="none" />
        {/* Mắt to tròn, có đốm sáng */}
        <ellipse cx="39.8" cy="53" rx="4.3" ry="4.9" fill="#1B2328" />
        <ellipse cx="60.2" cy="53" rx="4.3" ry="4.9" fill="#1B2328" />
        <circle cx="41.3" cy="51" r="1.6" fill="#FFFFFF" />
        <circle cx="61.7" cy="51" r="1.6" fill="#FFFFFF" />
        <circle cx="38.3" cy="55.3" r="0.8" fill="#FFFFFF" />
        <circle cx="58.7" cy="55.3" r="0.8" fill="#FFFFFF" />
        {/* Mũi, miệng cười */}
        <path d="M49.3 58 Q50 58.6 50.7 58" stroke="#E0A083" strokeWidth="1.3" fill="none" />
        <path d="M45.3 62 Q50 63.6 54.7 62 Q53.6 67 50 67 Q46.4 67 45.3 62 Z" fill="#D9626A" stroke="#A8434D" strokeWidth="1" />
        {/* Tóc mái thưa, rẽ lệch */}
        <path d="M50 12 C32 12 22.5 25 22.5 45 C22.5 46.5 23.5 47.2 25 46.8 C38 43.5 50 37 57 27 C60 35 66 42 75 46.8 C76.5 47.2 77.5 46.5 77.5 45 C77.5 25 68 12 50 12 Z" fill="#40535D" />
        <path d="M25 46.8 C38 43.5 50 37 57 27 C60 35 66 42 75 46.8" stroke="#24323A" strokeWidth="1.1" fill="none" />
        <path d="M29 41.5 C37 38.5 44.5 33.5 49 27.5 M71 40 C67.5 37 65 33.5 63.5 29.5" stroke="#2C3C45" strokeWidth="0.9" fill="none" />
        <path d="M31 25 C35 19.5 41 17 47 16.8" stroke="#5F7580" strokeWidth="2.2" fill="none" />
        {/* Kẹp tóc */}
        <path d="M68.3 29.5 L74 36.5" stroke="#24323A" strokeWidth="5.4" />
        <path d="M68.3 29.5 L74 36.5" stroke="#A5E8CC" strokeWidth="3.2" />
      </g>
      <rect x="1" y="1" width="98" height="98" rx="28" fill="none" stroke="#CBD5E1" strokeWidth="1" />
    </svg>
  )
}
