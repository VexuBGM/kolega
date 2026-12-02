export type ButtonProps = {
  label: string;
  onClick?: () => void;
  /** „primary“ е главното действие (наситен цвят), „secondary“ е всичко друго. */
  variant?: "primary" | "secondary";
  disabled?: boolean;
  testId?: string;
};

/**
 * Бутон с височина за пръст (44 px). Главното действие на екрана е „primary“,
 * например „+ Нова“, което показва формата.
 */
export function Button(props: ButtonProps) {
  return (
    <button
      type="button"
      className={props.variant === "secondary" ? "btn" : "btn btn-primary"}
      data-block="button"
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.label}
    </button>
  );
}
