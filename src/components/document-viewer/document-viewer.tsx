import React, { useState } from "react";

export interface DocumentViewerDocument {
  id: string;
  name: string;
  url: string;
  /** Total pages in the document, if known. Defaults to 1. */
  pageCount?: number;
}

export interface DocumentAnnotation {
  documentId: string;
  page: number;
  text: string;
}

export interface DocumentViewerProps {
  documents: DocumentViewerDocument[];
  onAnnotationAdd?: (annotation: DocumentAnnotation) => void;
}

export const DocumentViewer: React.FC<DocumentViewerProps> = ({
  documents,
  onAnnotationAdd,
}) => {
  const [activeId, setActiveId] = useState(documents[0]?.id);
  const [page, setPage] = useState(1);
  const [annotationText, setAnnotationText] = useState("");
  const [annotationsByDoc, setAnnotationsByDoc] = useState<
    Record<string, DocumentAnnotation[]>
  >({});

  const activeDocument = documents.find((doc) => doc.id === activeId) ?? documents[0];
  const totalPages = activeDocument?.pageCount ?? 1;

  if (!activeDocument) return null;

  const selectDocument = (id: string) => {
    setActiveId(id);
    setPage(1);
  };

  const goToPage = (next: number) => {
    setPage(Math.min(Math.max(next, 1), totalPages));
  };

  const addAnnotation = () => {
    if (!annotationText.trim()) return;
    const annotation: DocumentAnnotation = {
      documentId: activeDocument.id,
      page,
      text: annotationText,
    };
    setAnnotationsByDoc((prev) => ({
      ...prev,
      [activeDocument.id]: [...(prev[activeDocument.id] ?? []), annotation],
    }));
    setAnnotationText("");
    onAnnotationAdd?.(annotation);
  };

  const annotations = annotationsByDoc[activeDocument.id] ?? [];

  return (
    <div data-testid="document-viewer">
      <div role="tablist">
        {documents.map((doc) => (
          <button
            key={doc.id}
            type="button"
            aria-selected={doc.id === activeDocument.id}
            onClick={() => selectDocument(doc.id)}
          >
            {doc.name}
          </button>
        ))}
      </div>

      <iframe title={activeDocument.name} src={`${activeDocument.url}#page=${page}`} />

      <div>
        <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
          Previous page
        </button>
        <span data-testid="page-indicator">
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          aria-label="Next page"
          disabled={page >= totalPages}
          onClick={() => goToPage(page + 1)}
        >
          Next page
        </button>
      </div>

      <div>
        <label htmlFor="document-annotation-input">Annotation text</label>
        <input
          id="document-annotation-input"
          value={annotationText}
          onChange={(e) => setAnnotationText(e.target.value)}
        />
        <button type="button" onClick={addAnnotation}>
          Add annotation
        </button>
        <ul>
          {annotations.map((annotation, index) => (
            <li key={index}>{annotation.text}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default DocumentViewer;
