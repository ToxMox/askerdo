export type GuidePage = { page: string; title: string; summary: string }
export declare const GUIDE_HOME: 'README.md'
export declare function guideHref(repo: string, page: string, version?: string): string
export declare function guideIndex(pages: string[], texts: (string | undefined)[]): GuidePage[]
export declare function summaryOf(text?: string): string
