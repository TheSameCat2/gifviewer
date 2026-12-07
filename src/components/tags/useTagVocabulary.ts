"use client";

import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { TAG_CATEGORIES, type TagDefinition } from "@/lib/ai/types";
import { errorMessage, fetchTagVocabulary } from "./tag-api";

export interface UseTagVocabularyResult {
  vocabulary: TagDefinition[];
  setVocabulary: Dispatch<SetStateAction<TagDefinition[]>>;
  categories: string[];
  allowedCategories: string[];
  loading: boolean;
  loadError: string | null;
  /** Refetch the vocabulary. Pass true to refresh without the loading state. */
  loadVocabulary: (silent?: boolean) => Promise<void>;
}

/**
 * Loads the shared tag vocabulary from `/api/tags` and keeps a local copy the
 * editor can update after mutations.
 */
export function useTagVocabulary(): UseTagVocabularyResult {
  const [vocabulary, setVocabulary] = useState<TagDefinition[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [allowedCategories, setAllowedCategories] = useState<string[]>(() => [
    ...TAG_CATEGORIES,
  ]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadVocabulary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchTagVocabulary();
      setVocabulary(data.tags);
      setCategories(data.categories);
      if (data.allowedCategories.length > 0) {
        setAllowedCategories(data.allowedCategories);
      }
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error, "Failed to load the tag vocabulary"));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVocabulary();
  }, [loadVocabulary]);

  return {
    vocabulary,
    setVocabulary,
    categories,
    allowedCategories,
    loading,
    loadError,
    loadVocabulary,
  };
}
