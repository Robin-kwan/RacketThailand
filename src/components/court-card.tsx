"use client";

import { ResilientImage as Image } from "@/components/resilient-image";
import Link from "next/link";
import { ImageOff } from "lucide-react";
import type { ElementType, ReactNode } from "react";

type CourtCardProps = {
  name: string;
  href?: string | null;
  imageUrl: string;
  thumbnailUrl?: string | null;
  imageAlt?: string;
  imagePlaceholderLabel?: string;
  location?: string | null;
  details?: string[];
  primaryBadge?: string | null;
  secondaryBadge?: string | null;
  className?: string;
  titleClassName?: string;
  imageAspectClass?: string;
  showDetails?: boolean;
  openInNewTab?: boolean;
  footer?: ReactNode;
};

export function CourtCard({
  name,
  href,
  imageUrl,
  thumbnailUrl,
  imageAlt,
  imagePlaceholderLabel,
  location,
  details = [],
  primaryBadge,
  secondaryBadge,
  className,
  titleClassName,
  imageAspectClass = "aspect-[4/3]",
  showDetails = true,
  openInNewTab = true,
  footer,
}: CourtCardProps) {
  const Wrapper: ElementType = href ? Link : "div";
  const wrapperProps = href
    ? {
        href,
        ...(openInNewTab
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {}),
      }
    : {};

  return (
    <Wrapper
      {...wrapperProps}
      className={`group flex h-full flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm transition-[transform,border-color,box-shadow] duration-300 hover:-translate-y-1 hover:border-slate-300 hover:shadow-[0_16px_34px_rgb(15_23_42/0.12)] focus-visible:ring-2 focus-visible:ring-[var(--rt-primary)] ${className ?? ""}`}
    >
      <div className="overflow-hidden border-b border-slate-100 bg-slate-100">
        <div className={`relative ${imageAspectClass} w-full`}>
          {imagePlaceholderLabel ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[linear-gradient(145deg,#e8f3ed,#f5f8f6)] px-3 text-center text-xs font-medium text-slate-500">
              <ImageOff className="size-7 text-emerald-700/55" aria-hidden />
              <span>{imagePlaceholderLabel}</span>
            </div>
          ) : (
            <Image
              src={imageUrl}
              thumbnailSrc={thumbnailUrl}
              alt={imageAlt ?? name ?? "Court image"}
              fill
              sizes="(max-width: 640px) calc(100vw - 3rem), (max-width: 1024px) 50vw, 33vw"
              className="object-cover transition duration-300 group-hover:scale-105"
            />
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-1.5 px-3 py-2 sm:gap-2 sm:px-5 sm:py-3">
        <div className="space-y-0.5">
          <h3
            className={`line-clamp-2 text-sm font-semibold leading-snug text-slate-900 sm:text-base ${titleClassName ?? ""}`}
          >
            {name || "Court"}
          </h3>
          {location ? (
            <p className="line-clamp-2 text-xs leading-snug text-slate-600" title={location}>
              {location}
            </p>
          ) : null}
        </div>

        {showDetails && details.length > 0 && (
          <ul className="space-y-1 text-xs leading-snug text-slate-600 sm:space-y-1.5">
            {details.map((detail, index) => (
              <li key={`${name}-detail-${index}`} className="line-clamp-2" title={detail}>
                {detail}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-auto flex flex-col gap-1.5 sm:gap-2">
          {(primaryBadge || secondaryBadge) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase text-slate-500 sm:gap-3 sm:text-xs">
              {primaryBadge && (
                <span className="inline-flex rounded-full bg-[rgb(var(--rt-primary-rgb)/0.08)] px-2 py-0.5 text-[var(--rt-primary)] sm:px-3 sm:py-1">
                  {primaryBadge}
                </span>
              )}
              {secondaryBadge && (
                <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 normal-case sm:px-3 sm:py-1 sm:text-[11px]">
                  {secondaryBadge}
                </span>
              )}
            </div>
          )}

          {footer}
        </div>
      </div>
    </Wrapper>
  );
}
