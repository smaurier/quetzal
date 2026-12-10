'use client';
import { useTranslations } from 'next-intl';
import { CardFace } from './card-face.js';

interface Props {
  cards: { id: string; label: string; imageId: string | null }[];
  markedCardIds: readonly string[];
  onToggle: (cardId: string, marked: boolean) => void;
  disabled: boolean;
  /** #107 : `false` remplace le nom par sa position, à la vue comme pour un lecteur d'écran. */
  showCardNames: boolean;
}

// Quatre colonnes, seize cases : la grille est la tabla, l ordre du tableau
// est celui de la tabla. Aucun tri ici, sinon la projection en grille du
// domaine et l affichage divergeraient et une figure validée par le serveur
// n aurait pas l air gagnante à l écran.
export function TablaGrid({ cards, markedCardIds, onToggle, disabled, showCardNames }: Props) {
  const t = useTranslations('module.loto.player');
  const marked = new Set(markedCardIds);
  return (
    <div className="grid grid-cols-4 gap-1.5" data-testid="tabla">
      {cards.map((card, index) => {
        const isMarked = marked.has(card.id);
        return (
          <CardFace
            key={card.id}
            // ⛔ Décision du 10/12 : jamais le mot dans le nom accessible quand
            // il est masqué à la vue, il donnerait la réponse aux seuls élèves
            // qui utilisent un lecteur d'écran.
            label={showCardNames ? card.label : t('cardN', { n: index + 1 })}
            imageId={card.imageId}
            marked={isMarked}
            size="lg"
            onClick={disabled ? undefined : () => onToggle(card.id, !isMarked)}
          />
        );
      })}
    </div>
  );
}
