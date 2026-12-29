import { AuthApiError } from "@neondatabase/neon-js/auth"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { Login } from "@/pages/Login"

const { signIn, toastError, session } = vi.hoisted(() => ({
  signIn: vi.fn(),
  toastError: vi.fn(),
  session: { isPending: false, data: null },
}))

vi.mock("@/lib/auth", () => ({
  isNeonAuthConfigured: true,
  getNeonAuthClient: () => ({
    useSession: () => session,
    signIn: { email: signIn },
  }),
}))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

const credentials = { email: "user@example.com", password: "test-password" }
const destination = "/assignments/42?view=activity"
const assign = vi.fn()
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")!

function submitSignIn(rememberMe = false) {
  render(<MemoryRouter initialEntries={[{ pathname: "/login", state: { from: destination } }]}><Login /></MemoryRouter>)
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: credentials.email } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: credentials.password } })
  if (rememberMe) fireEvent.click(screen.getByRole("checkbox", { name: "Remember me for 7 days" }))
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
}

describe("email sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    session.isPending = false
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
    expect(signIn).toHaveBeenCalledWith({ ...credentials, callbackURL: destination, rememberMe: false })
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
  })

  it.each([
    {
      detail: "an invalid credentials error",
      error: new AuthApiError("Invalid login credentials", 401, "invalid_credentials"),
      expected: "Invalid login credentials",
    },
    {
      detail: "a server error",
      error: new AuthApiError("Internal provider details", 503, "unexpected_failure"),
      expected: "Something went wrong. Try again.",
    },
    {
      detail: "a network error",
      error: new TypeError("Failed to fetch"),
      expected: "Something went wrong. Try again.",
    },
    {
      detail: "a request timeout",
      error: new DOMException("The request timed out", "TimeoutError"),
      expected: "The sign-in service took too long to respond. Try again.",
    },
  ])("stays on the form when the Neon SDK throws $detail", async ({ error, expected }) => {
    signIn.mockRejectedValue(error)
    submitSignIn()

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expected))
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled()
  })

  it("redirects to the requested workspace page after successful sign-in", async () => {
    signIn.mockResolvedValue({ data: {}, error: null })
    submitSignIn()

    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(destination))
    expect(toastError).not.toHaveBeenCalled()
  })

  it("can request a persistent session while the previous session check is pending", async () => {
    session.isPending = true
    signIn.mockResolvedValue({ data: {}, error: null })
    submitSignIn(true)

    expect(signIn).toHaveBeenCalledWith({ ...credentials, callbackURL: destination, rememberMe: true })
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(destination))
  })
})
