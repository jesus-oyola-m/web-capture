import { setUpAxiosConfig } from '@/config'
import EmailVerificationPage from '@/pages/EmailVerification/EmailVerification'
import HomePage from '@/pages/Home/Home'
import RootPage from '@/pages/Root/Root'
import SignInPage from '@/pages/SignIn/SignIn'
import SignUpPage from '@/pages/SignUp/signUp'
import { Suspense, lazy } from 'react'
import { RouterProvider, createBrowserRouter } from 'react-router-dom'
import { AuthGuard } from './guards'

setUpAxiosConfig()

const WatchLivePage = lazy(async () => import('@/pages/WatchLive/WatchLive'))

const router = createBrowserRouter([
  {
    element: <RootPage />,
    children: [
      {
        path: '/',
        element: <HomePage />
      },
      {
        path: 'watch/:roomId',
        element: (
          <Suspense fallback={<div className='min-h-[100dvh] bg-black' />}>
            <WatchLivePage />
          </Suspense>
        )
      },
      {
        element: <AuthGuard />,
        children: [
          {
            path: 'sign-in',
            element: <SignInPage />
          },
          {
            path: 'sign-up',
            element: <SignUpPage />
          }
        ]
      },
      {
        path: 'email-verification/:verificationToken',
        element: <EmailVerificationPage />
      }
    ]
  }
])

export const Routing = () => <RouterProvider {...{ router }} />
