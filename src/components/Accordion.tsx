import React, { useState } from 'react';

export interface AccordionItem {
  id: string;
  title: React.ReactNode;
  content: React.ReactNode;
  disabled?: boolean;
}

export interface AccordionProps {
  items: AccordionItem[];
  /** Allow multiple items to be open at once. Defaults to false (single-open). */
  allowMultiple?: boolean;
  /** Initially expanded item ids. */
  defaultOpenIds?: string[];
  className?: string;
}

export const Accordion: React.FC<AccordionProps> = ({
  items,
  allowMultiple = false,
  defaultOpenIds = [],
  className,
}) => {
  const [openIds, setOpenIds] = useState<string[]>(defaultOpenIds);

  const toggle = (id: string) => {
    setOpenIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((openId) => openId !== id);
      }
      return allowMultiple ? [...prev, id] : [id];
    });
  };

  return (
    <div className={className} data-testid="accordion">
      {items.map((item) => {
        const isOpen = openIds.includes(item.id);
        const panelId = `accordion-panel-${item.id}`;
        const headerId = `accordion-header-${item.id}`;
        return (
          <div key={item.id} className="accordion-item">
            <button
              type="button"
              id={headerId}
              className="accordion-header"
              aria-expanded={isOpen}
              aria-controls={panelId}
              disabled={item.disabled}
              onClick={() => toggle(item.id)}
            >
              {item.title}
            </button>
            <div
              id={panelId}
              role="region"
              aria-labelledby={headerId}
              className={`accordion-panel${isOpen ? ' accordion-panel--open' : ''}`}
              style={{
                overflow: 'hidden',
                maxHeight: isOpen ? '1000px' : '0px',
                opacity: isOpen ? 1 : 0,
                transition: 'max-height 0.3s ease, opacity 0.3s ease',
              }}
            >
              {item.content}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default Accordion;
