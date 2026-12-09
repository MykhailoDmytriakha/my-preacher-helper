import { useState, useCallback, useEffect, useRef } from "react";

import { useStructureWriter } from "@/components/sermon/structureWriter";
import { Sermon, Item, Thought } from "@/models/models";
import { debugLog } from "@/utils/debugMode";
import { skippedWrite, type WriteOperation } from '@/utils/recoverableWrite';
import { deleteSermonThought } from '@/utils/sermonThoughtEdits';

import { trackThoughtPlacement } from '../utils/structure';

interface UseSermonActionsProps {
    sermon: Sermon | null;
    setSermon: React.Dispatch<React.SetStateAction<Sermon | null>>;
    setContainers: React.Dispatch<React.SetStateAction<Record<string, Item[]>>>;
    containersRef: React.MutableRefObject<Record<string, Item[]>>;
    pendingThoughtPlacements?: Set<Promise<unknown>>;
    onPlacementCaptured?: (thoughtId: string, containers: Record<string, Item[]>) => void;
}

export function useSermonActions({
    sermon,
    setSermon,
    setContainers,
    containersRef,
    pendingThoughtPlacements,
    onPlacementCaptured,
}: UseSermonActionsProps) {
    const writer = useStructureWriter();
    const [editingItem, setEditingItem] = useState<Item | null>(null);
    const [addingThoughtToSection, setAddingThoughtToSection] = useState<string | null>(null);
    const sermonRef = useRef(sermon);
    useEffect(() => {
        sermonRef.current = sermon;
    }, [sermon]);

    const handleEdit = useCallback((item: Item) => {
        setEditingItem(item);
        setAddingThoughtToSection(null);
    }, []);

    const handleCloseEdit = useCallback(() => {
        setEditingItem(null);
        setAddingThoughtToSection(null);
    }, []);

    const handleAddThoughtToSection = useCallback((sectionId: string, outlinePointId?: string) => {
        debugLog('Structure: add thought requested', { sectionId, outlinePointId });
        const emptyThought: Item = {
            id: `temp-${Date.now()}`,
            content: '',
            requiredTags: [],
            customTagNames: [],
            outlinePointId,
        };
        setEditingItem(emptyThought);
        setAddingThoughtToSection(sectionId);
    }, []);

    const handleDeleteThought = useCallback((sermonId: string, shown: Thought): WriteOperation => {
        if (sermonRef.current?.id !== sermonId) return skippedWrite();
        const thoughtId = shown.id;

        const sameOpening = (current: Sermon | null): current is Sermon => {
            if (current?.id !== sermonId) return false;
            const live = current.thoughts.find(candidate => candidate.id === thoughtId);
            return !live || live.date === shown.date;
        };
        // The writer removes the thought from both saved lists in this edit. The visible board can
        // still carry an AI preview, so remove the card from that current layout after capture.
        const persistence = writer.deleteThought(sermonId, shown).then(() => {
            if (!sameOpening(sermonRef.current)) return;
            const next = Object.fromEntries(Object.entries(containersRef.current)
                .map(([section, items]) => [section, items.filter(card => card.id !== thoughtId)]));
            containersRef.current = next;
            setContainers(next);
            setSermon(current => sameOpening(current) ? deleteSermonThought(current, thoughtId) : current);
            onPlacementCaptured?.(thoughtId, next);
        });
        void persistence.catch(() => undefined);
        trackThoughtPlacement(persistence, pendingThoughtPlacements);
        return persistence;
    }, [containersRef, pendingThoughtPlacements, setContainers, setSermon, writer, onPlacementCaptured]);

    return {
        editingItem,
        addingThoughtToSection,
        handleEdit,
        handleCloseEdit,
        handleAddThoughtToSection,
        handleDeleteThought,
    };
}
