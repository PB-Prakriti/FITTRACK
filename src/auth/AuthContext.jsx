import { createContext, useContext, useEffect, useState } from 'react'
import { isSupabaseConfigured, supabaseClient } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!isSupabaseConfigured || !supabaseClient) {
      setLoading(false)
      return undefined
    }

    let active = true
    let authEventReceived = false
    const { data: { subscription } } = supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
      authEventReceived = true
      if (active) {
        setSession(nextSession)
        setLoading(false)
      }
    })

    supabaseClient.auth.getSession().then(({ data, error }) => {
      if (!active || authEventReceived) return
      setSession(error ? null : data.session)
      setLoading(false)
    }).catch(() => {
      if (active && !authEventReceived) {
        setSession(null)
        setLoading(false)
      }
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  async function signIn(email, password) {
    if (!supabaseClient) throw new Error('Supabase is not configured yet.')
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password })
    if (error) throw error
    return data
  }

  async function signUp(email, password) {
    if (!supabaseClient) throw new Error('Supabase is not configured yet.')
    const { data, error } = await supabaseClient.auth.signUp({ email, password })
    if (error) throw error
    return data
  }

  async function signOut() {
    if (!supabaseClient) throw new Error('Supabase is not configured yet.')
    const { error } = await supabaseClient.auth.signOut()
    if (error) throw error
  }

  return <AuthContext.Provider value={{ session, user: session?.user || null, loading, configured: isSupabaseConfigured, signIn, signUp, signOut }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider.')
  return context
}
