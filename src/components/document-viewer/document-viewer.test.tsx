import { render, screen, fireEvent } from "@testing-library/react";
import { DocumentViewer } from "./document-viewer";

const documents = [
  { id: "doc-1", name: "Report.pdf", url: "/docs/report.pdf" },
  { id: "doc-2", name: "Invoice.pdf", url: "/docs/invoice.pdf" },
];

describe("DocumentViewer", () => {
  it("renders the active document in a PDF viewer", () => {
    render(<DocumentViewer documents={documents} />);
    const frame = screen.getByTitle("Report.pdf");
    expect(frame).toBeInTheDocument();
    expect(frame).toHaveAttribute("src", "/docs/report.pdf#page=1");
  });

  it("navigates between documents", () => {
    render(<DocumentViewer documents={documents} />);
    fireEvent.click(screen.getByRole("button", { name: "Invoice.pdf" }));
    expect(screen.getByTitle("Invoice.pdf")).toBeInTheDocument();
  });

  it("navigates pages", () => {
    render(<DocumentViewer documents={documents} />);
    expect(screen.getByTestId("page-indicator")).toHaveTextContent("Page 1 of 1");
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
  });

  it("adds annotations to the current document", () => {
    const onAnnotationAdd = jest.fn();
    render(
      <DocumentViewer documents={documents} onAnnotationAdd={onAnnotationAdd} />
    );
    fireEvent.change(screen.getByLabelText("Annotation text"), {
      target: { value: "Check totals" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add annotation" }));
    expect(screen.getByText(/Check totals/)).toBeInTheDocument();
    expect(onAnnotationAdd).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: "doc-1", page: 1, text: "Check totals" })
    );
  });
});
