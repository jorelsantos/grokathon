import { useState } from "react";

type PasscodeGateProps = {
  error: string;
  onSubmit: (code: string) => void;
};

export function PasscodeGate({ error, onSubmit }: PasscodeGateProps) {
  const [value, setValue] = useState("");

  return (
    <main className="stage fadein">
      <form
        className="passcode"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(value);
        }}
      >
        <h1>Ops passcode</h1>
        <label htmlFor="ops-passcode">Passcode</label>
        <input
          id="ops-passcode"
          type="password"
          autoComplete="current-password"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button className="btn primary" type="submit">
          Continue
        </button>
        {error ? (
          <p className="warn" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </main>
  );
}
