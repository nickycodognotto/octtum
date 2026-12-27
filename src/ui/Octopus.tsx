import still from '../../assets/icon/mark-64.svg'
import swim from '../../assets/icon/swim-64.svg'

/** The octopus of the logo. It swims while an agent works. Sizes are multiples of 64 or 32, so that every pixel stays square. */
export const Octopus = ({ size = 192, busy = false, travels = false }: { size?: 64 | 128 | 192; busy?: boolean; /** It moves to its next place instead of appearing there. One at a time. */ travels?: boolean }) => (
  <span className={`octopus${busy ? ' busy-octopus' : ''}`} style={{ width: size, height: size, viewTransitionName: travels ? 'octopus' : undefined }} aria-hidden="true">
    <img src={still} width={size} height={size} alt="" /><img src={swim} width={size} height={size} alt="" />
  </span>
)
