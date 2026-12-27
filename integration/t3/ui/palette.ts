// Match the desktop mark's waiting dot. Small type needs a deeper light-theme
// ink on white, especially inside a tinted badge.
export const sky = {
  ink: "text-[#00618e] dark:text-[#39c9ff]",
  stroke: "text-[#008ac7] dark:text-[#39c9ff]",
  fill: "bg-[#008ac7] dark:bg-[#39c9ff]",
  badge: "bg-[#008ac7]/10 text-[#005a84] dark:bg-[#39c9ff]/10 dark:text-[#39c9ff]",
};
// The thin edge of the answer AskerDo recommends, the same wherever it stands. A pressed answer is violet.
export const recommended = "border-[#008ac7]/45 ring-[#008ac7]/45 dark:border-[#39c9ff]/40 dark:ring-[#39c9ff]/40";
// Violet marks selection and actions. Color always accompanies a label, icon
// or shape so the active area and warnings remain clear without hue.
export const violet = "text-[#6913d2] dark:text-[#bc82ff]";
export const primary = "bg-[#7521e4] text-white hover:bg-[#6417c9] dark:hover:bg-[#8630f5]";
export const pressed = "aria-pressed:bg-[#7521e4] aria-pressed:text-white aria-pressed:shadow-sm aria-pressed:hover:bg-[#6417c9]";
export const amber = "text-amber-800 dark:text-[#ffb300]";
// Question controls under a finger. iOS zooms the page for a field below 16px.
export const touch = "pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11 pointer-coarse:[&_summary]:py-3.5 " +
  "pointer-coarse:[&_label:has([type=checkbox],[type=radio])]:min-h-11 " +
  "pointer-coarse:[&_input[type=text]]:min-h-11 pointer-coarse:[&_input[type=text]]:text-base pointer-coarse:[&_textarea]:min-h-11 pointer-coarse:[&_textarea]:text-base";
export const completed = "bg-green-600 dark:bg-green-500";
export const success = "text-green-700 dark:text-green-400";
