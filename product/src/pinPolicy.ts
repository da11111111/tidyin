/** Any characters and any length; only an empty passcode is refused. */
export function validPin(pin: string) { return pin.length > 0; }
