import brandMark from "../../assets/brand/agenvas-mark.webp";
import "./BrandLogo.css";

type BrandLogoVariant = "horizontal" | "square";

/** Use decorative logos when the enclosing link already names its destination. */
export function BrandLogo({
  variant = "horizontal",
  decorative = false,
  className = "",
}: {
  variant?: BrandLogoVariant;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <span className={`brand-logo brand-logo--${variant} ${className}`} aria-hidden={decorative || undefined}>
      <img
        src={brandMark}
        alt={!decorative && variant === "square" ? "Agenvas" : ""}
        width={128}
        height={128}
        draggable={false}
        decoding="async"
      />
      {variant === "horizontal" ? <span>Agenvas</span> : null}
    </span>
  );
}
