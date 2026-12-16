import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "@/app/queryClient";
import type { ComicDramaDocument } from "@/shared/api/comicDrama";
import { translate } from "@/shared/i18n";
import { selectValue } from "@/test/controls";
import { newEpisode } from "./comicDramaDraft";
import { EMPTY_EDIT } from "./comicDramaTimeline";
import { InitialMusic, useInitialMusic } from "./DramaMusic";

function Recommendation({ document, enabled }: { document: ComicDramaDocument; enabled: boolean }) {
  const music = useInitialMusic("series", document, enabled);
  return <InitialMusic music={music} disabled={false} />;
}

function brief(style: string): ComicDramaDocument {
  return {
    style,
    narrationVoice: "",
    references: [],
    chapters: [],
    episodes: [newEpisode("月下"), newEpisode("朝阳")],
  };
}

function open(document: ComicDramaDocument) {
  const client = createQueryClient();
  const ui = (doc: ComicDramaDocument, enabled = true) => (
    <QueryClientProvider client={client}>
      <Recommendation document={doc} enabled={enabled} />
    </QueryClientProvider>
  );
  const { rerender } = render(ui(document));
  return (doc: ComicDramaDocument, enabled = true) => rerender(ui(doc, enabled));
}

describe("soundtrack at first approval", () => {
  it("matches the original art direction even when the interface language has changed", () => {
    const rerender = open(brief(translate("ja", "drama.styleInk")));
    const selection = screen.getByRole("combobox", { name: "全剧配乐" });
    expect(selection).toHaveTextContent("江上清风");
    expect(screen.getByRole("button", { name: "试听 江上清风" })).toBeEnabled();
    rerender(brief(translate("ru", "drama.styleScifi")));
    expect(selection).toHaveTextContent("星际回声");
    rerender(brief(translate("en", "drama.styleWarm")));
    expect(selection).toHaveTextContent("橘子汽水");
    rerender(brief(translate("zh", "drama.styleNoir")));
    expect(selection).toHaveTextContent("夜雨未歇");
    rerender(brief("自定义画风"));
    expect(selection).toHaveTextContent("无配乐");
  });

  it("keeps an explicit choice across quote refreshes and never replaces an existing edit", async () => {
    const user = userEvent.setup();
    const doc = brief(translate("zh", "drama.styleAnime"));
    const rerender = open(doc);
    const selection = () => screen.getByRole("combobox", { name: "全剧配乐" });
    await selectValue(selection(), "drama.sunday");
    expect(selection()).toHaveTextContent("橘子汽水");
    rerender(doc, false);
    expect(screen.queryByRole("combobox")).toBeNull();
    rerender(doc);
    expect(selection()).toHaveTextContent("橘子汽水");
    await user.click(selection());
    await user.click(await screen.findByRole("option", { name: "无配乐" }));
    expect(screen.queryByRole("button", { name: /试听/ })).toBeNull();
    rerender(doc, false);
    rerender(doc);
    expect(selection()).toHaveTextContent("无配乐");
    rerender({ ...doc, episodes: doc.episodes.map((ep, i) => (i ? { ...ep, edit: EMPTY_EDIT } : ep)) });
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
