import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChatMessage } from "./ChatMessage";
import { Composer } from "./Composer";
import { ProposalCard } from "./ProposalCard";

afterEach(cleanup);

describe("ChatMessage", () => {
  it("показва името на колегата над съобщението му", () => {
    render(<ChatMessage author="Треньор">Здравей. Колко бяга вчера?</ChatMessage>);
    const name = screen.getByText("Треньор");
    const body = screen.getByText("Здравей. Колко бяга вчера?");
    expect(name.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("chat-message").dataset.from).toBe("colleague");
  });

  it("съобщението на потребителя е без име", () => {
    render(<ChatMessage>7,5 км за 46:30.</ChatMessage>);
    const message = screen.getByTestId("chat-message");
    expect(message.dataset.from).toBe("user");
    expect(message.textContent).toBe("7,5 км за 46:30.");
  });

  it("показва прикачената карта под текста, при същото име", () => {
    render(
      <ChatMessage author="Треньор" attachment={<div data-testid="attached">карта</div>}>
        Да го сложа ли в графика ти?
      </ChatMessage>,
    );
    const body = screen.getByText("Да го сложа ли в графика ти?");
    const attached = screen.getByTestId("attached");
    expect(screen.getByTestId("chat-message").contains(attached)).toBe(true);
    expect(body.compareDocumentPosition(attached) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("ProposalCard", () => {
  it("има бутони „Приеми“ и „Откажи“, които съобщават избора", () => {
    const choices: string[] = [];
    render(
      <ProposalCard
        label="Предложение към Организатора"
        onAccept={() => choices.push("accept")}
        onDecline={() => choices.push("decline")}
      >
        Дълго бягане, 8 км
      </ProposalCard>,
    );
    expect(screen.getByText("Предложение към Организатора")).toBeTruthy();
    expect(screen.getByText("Дълго бягане, 8 км")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Приеми" }));
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(choices).toEqual(["accept", "decline"]);
  });
});

describe("Composer", () => {
  it("изпраща написаното и изчиства полето", () => {
    const sent: string[] = [];
    render(<Composer placeholder="Пиши на Треньора…" onSend={(text) => sent.push(text)} />);
    const field = screen.getByPlaceholderText("Пиши на Треньора…") as HTMLInputElement;
    expect(screen.getByRole("textbox", { name: "Пиши на Треньора…" })).toBe(field);
    fireEvent.change(field, { target: { value: "  Кога да е следващото дълго?  " } });
    fireEvent.click(screen.getByRole("button", { name: "Изпрати" }));
    expect(sent).toEqual(["Кога да е следващото дълго?"]);
    expect(field.value).toBe("");
  });

  it("изпраща и с Enter", () => {
    const sent: string[] = [];
    render(<Composer placeholder="Пиши на KOLEGA…" onSend={(text) => sent.push(text)} />);
    const field = screen.getByPlaceholderText("Пиши на KOLEGA…");
    fireEvent.change(field, { target: { value: "Здравей" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(sent).toEqual(["Здравей"]);
  });

  it("не изпраща празно съобщение", () => {
    const sent: string[] = [];
    render(<Composer placeholder="Пиши на KOLEGA…" onSend={(text) => sent.push(text)} />);
    fireEvent.change(screen.getByPlaceholderText("Пиши на KOLEGA…"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Изпрати" }));
    expect(sent).toEqual([]);
  });
});
