import { create } from "zustand";

type ProjectView = "GRID" | "LIST";

interface NavigationState {
  collapsed: boolean;
  toggle: () => void;
  projectView: ProjectView;
  setProjectView: (view: ProjectView) => void;
}

/** Presentation preference only; survives navigation without storing server or credential data. */
export const useNavigationStore = create<NavigationState>(set => ({
  projectView: "GRID",
  setProjectView: projectView => set({ projectView }),
  collapsed: false,
  toggle: () => set(state => ({ collapsed: !state.collapsed })),
}));
