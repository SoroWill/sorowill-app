export interface SearchableItem {
  id: string;
  category: string;
  baseScore: number;
}

export interface UserSearchPreferences {
  preferredCategories: Record<string, number>;
  clickedItemIds: Record<string, number>;
}

export function recordSearchClick(
  prefs: UserSearchPreferences,
  item: Pick<SearchableItem, "id" | "category">,
): UserSearchPreferences {
  return {
    preferredCategories: {
      ...prefs.preferredCategories,
      [item.category]: (prefs.preferredCategories[item.category] ?? 0) + 1,
    },
    clickedItemIds: {
      ...prefs.clickedItemIds,
      [item.id]: (prefs.clickedItemIds[item.id] ?? 0) + 1,
    },
  };
}

export function rankPersonalizedResults<T extends SearchableItem>(
  items: T[],
  prefs: UserSearchPreferences,
): Array<T & { personalizedScore: number }> {
  return items
    .map((item) => {
      const catBoost = (prefs.preferredCategories[item.category] ?? 0) * 0.25;
      const clickBoost = (prefs.clickedItemIds[item.id] ?? 0) * 0.5;
      return {
        ...item,
        personalizedScore: item.baseScore + catBoost + clickBoost,
      };
    })
    .sort((a, b) => b.personalizedScore - a.personalizedScore);
}
