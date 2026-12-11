import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Login } from "@/pages/Login"

const { signIn, toastError } = vi.hoisted(() => ({ signIn: vi.fn(), toastError: vi.fn() }))

vi.mock("@/lib/auth", () => ({
  isNeonAuthConfigured: true,
  getNeonAuthClient: () => ({
    useSession: () => ({ isPending: false, data: null }),
    signIn: { email: signIn },
  }),
}))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

const credentials = { email: "user@example.com", password: "test-password" }
const destination = "/assignments/42?view=activity"
const assign = vi.fn()
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")!

function submitSignIn() {
  render(<MemoryRouter initialEntries={[{ pathname: "/login", state: { from: destination } }]}><Login /></MemoryRouter>)
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: credentials.email } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: credentials.password } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
}

describe("email sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom Location methods cannot be replaced directly.
    const browser = new Proxy(window, {
      get(target, property) {
        if (property === "location") return { assign }
        return Reflect.get(target, property, target)
      },
    })
    Object.defineProperty(globalThis, "window", { configurable: true, value: browser })
  })

  afterEach(() => {
    Object.defineProperty(globalThis, "window", originalWindow)
  })

  it.each([
    { detail: "with a message", message: "Invalid email or password", expected: "Invalid email or password" },
    { detail: "without a message", message: undefined, expected: "Sign-in failed. Please try again." },
  ])("stays on the form when Neon returns an error $detail", async ({ message, expected }) => {
    signIn.mockResolvedValue({ data: null, error: { message } })
    submitSignIn()

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expected))
    expect(signIn).toHaveBeenCalledWith({ ...credentials, callbackURL: destination })
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
  })

  it("redirects to the requested workspace page after successful sign-in", async () => {
    signIn.mockResolvedValue({ data: {}, error: null })
    submitSignIn()

    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(destination))
    expect(toastError).not.toHaveBeenCalled()
  })
})
