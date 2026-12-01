/** First paint on Linux routes stays black until the page body streams in. */
export default function LinuxLoading() {
    return <div className="fixed inset-0 z-[70] bg-[#070806]" aria-busy="true" />;
}
