import { loadFixture, setBalance, time } from '@nomicfoundation/hardhat-toolbox/network-helpers'
import { expect } from 'chai'
import { ethers } from 'hardhat'
import type { ContractTransactionResponse } from 'ethers'
import type { Letspin, VRFCoordinatorMock } from '../typechain-types'

const KEY_HASH = '0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae'
const CALLBACK_GAS = 200_000
const HOUR = 60 * 60

enum Status {
  None,
  Open,
  Drawing,
  Settled,
  Refunded,
}

enum Mode {
  Accept,
  Refuse,
  BurnGas,
}

const bet = { 2: ethers.parseEther('0.01'), 3: ethers.parseEther('0.01'), 5: ethers.parseEther('0.005'), 10: ethers.parseEther('0.002') }

async function deploy() {
  const [owner, ...players] = await ethers.getSigners()

  const coordinator = await ethers.deployContract('VRFCoordinatorMock')
  const subId = 1n
  const game = await ethers.deployContract('Letspin', [await coordinator.getAddress(), subId, KEY_HASH, CALLBACK_GAS])

  return { game, coordinator, owner, players, subId }
}

async function requestIdOf(game: Letspin, tx: ContractTransactionResponse): Promise<bigint> {
  const receipt = await tx.wait()
  for (const log of receipt!.logs) {
    const parsed = game.interface.parseLog(log)
    if (parsed?.name === 'DrawRequested') return parsed.args.requestId
  }
  throw new Error('No DrawRequested event')
}

async function fill(game: Letspin, size: 2 | 3 | 5 | 10, signers: Awaited<ReturnType<typeof ethers.getSigners>>) {
  let tx!: ContractTransactionResponse
  for (let i = 0; i < size; i++) {
    tx = await game.connect(signers[i]).join(size, i % 10, { value: bet[size] })
  }
  const roomId = await game.roomCount()
  return { roomId, requestId: await requestIdOf(game, tx) }
}

async function settle(coordinator: VRFCoordinatorMock, requestId: bigint, word: bigint) {
  const tx = await coordinator.fulfill(requestId, [word])
  await expect(tx).to.emit(coordinator, 'RandomWordsFulfilled').withArgs(requestId, true)
  return tx
}

describe('Letspin', () => {
  describe('configuration', () => {
    it('ships with the four default rooms', async () => {
      const { game } = await loadFixture(deploy)
      const configs = await game.getRoomConfigs()
      expect(configs.map((config) => [Number(config.size), config.betAmount, config.active])).to.deep.equal([
        [2, bet[2], true],
        [3, bet[3], true],
        [5, bet[5], true],
        [10, bet[10], true],
      ])
    })

    it('lets the owner add, reprice and disable room sizes', async () => {
      const { game } = await loadFixture(deploy)
      await expect(game.setRoomConfig(4, ethers.parseEther('0.02'), true)).to.emit(game, 'RoomConfigSet').withArgs(4, ethers.parseEther('0.02'), true)
      await game.setRoomConfig(2, ethers.parseEther('0.05'), false)

      const configs = await game.getRoomConfigs()
      expect(configs).to.have.length(5)
      expect(configs[0].betAmount).to.equal(ethers.parseEther('0.05'))
      expect(configs[0].active).to.equal(false)
    })

    it('rejects room configs outside the supported range', async () => {
      const { game } = await loadFixture(deploy)
      await expect(game.setRoomConfig(1, 1, true)).to.be.revertedWithCustomError(game, 'InvalidRoomConfig')
      await expect(game.setRoomConfig(21, 1, true)).to.be.revertedWithCustomError(game, 'InvalidRoomConfig')
      await expect(game.setRoomConfig(4, 0, true)).to.be.revertedWithCustomError(game, 'InvalidRoomConfig')
    })

    it('validates VRF settings', async () => {
      const { game, subId } = await loadFixture(deploy)
      await expect(game.setVrfConfig(subId, KEY_HASH, 99_999, 3)).to.be.revertedWithCustomError(game, 'InvalidVrfConfig')
      await expect(game.setVrfConfig(0, KEY_HASH, CALLBACK_GAS, 3)).to.be.revertedWithCustomError(game, 'InvalidVrfConfig')
      await expect(game.setVrfConfig(subId, KEY_HASH, 250_000, 5)).to.emit(game, 'VrfConfigSet').withArgs(subId, KEY_HASH, 250_000, 5)
      expect(await game.callbackGasLimit()).to.equal(250_000)
    })

    it('keeps admin functions behind the owner', async () => {
      const { game, players, subId } = await loadFixture(deploy)
      const stranger = game.connect(players[0])
      await expect(stranger.setRoomConfig(4, 1, true)).to.be.revertedWith('Only callable by owner')
      await expect(stranger.setVrfConfig(subId, KEY_HASH, CALLBACK_GAS, 3)).to.be.revertedWith('Only callable by owner')
      await expect(stranger.withdrawFees(players[0].address)).to.be.revertedWith('Only callable by owner')
      await expect(stranger.retryDraw(1)).to.be.revertedWith('Only callable by owner')
      await expect(stranger.pause()).to.be.revertedWith('Only callable by owner')
    })
  })

  describe('joining', () => {
    it('opens a room on the first join and seats players in order', async () => {
      const { game, players } = await loadFixture(deploy)
      await expect(game.connect(players[0]).join(3, 4, { value: bet[3] }))
        .to.emit(game, 'RoomCreated')
        .withArgs(1, 3, bet[3])
        .and.to.emit(game, 'PlayerJoined')
        .withArgs(1, players[0].address, 4, 0, '')
      await game.connect(players[1]).join(3, 7, { value: bet[3] })

      const room = await game.getRoom(1)
      expect(room.status).to.equal(Status.Open)
      expect(room.players).to.deep.equal([players[0].address, players[1].address])
      expect(room.characters.map(Number)).to.deep.equal([4, 7])
      expect(await game.openRoomOf(3)).to.equal(1)
    })

    it('reverts when reading a room that does not exist', async () => {
      const { game } = await loadFixture(deploy)
      await expect(game.getRoom(1)).to.be.revertedWithCustomError(game, 'RoomNotFound')
    })

    it('snapshots the nickname into the join event', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.connect(players[0]).setNickname('josh')
      await expect(game.connect(players[0]).join(2, 0, { value: bet[2] }))
        .to.emit(game, 'PlayerJoined')
        .withArgs(1, players[0].address, 0, 0, 'josh')
    })

    it('rejects bad joins', async () => {
      const { game, players } = await loadFixture(deploy)
      const player = game.connect(players[0])
      await expect(player.join(2, 10, { value: bet[2] })).to.be.revertedWithCustomError(game, 'InvalidCharacter')
      await expect(player.join(4, 0, { value: bet[2] })).to.be.revertedWithCustomError(game, 'RoomSizeUnavailable').withArgs(4)
      await expect(player.join(2, 0, { value: bet[3] / 2n })).to.be.revertedWithCustomError(game, 'WrongBetAmount').withArgs(bet[2])

      await player.join(3, 0, { value: bet[3] })
      await expect(player.join(3, 1, { value: bet[3] })).to.be.revertedWithCustomError(game, 'AlreadyJoined')
    })

    it('blocks joins while paused and resumes after unpause', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.pause()
      await expect(game.connect(players[0]).join(2, 0, { value: bet[2] })).to.be.revertedWithCustomError(game, 'EnforcedPause')
      await game.unpause()
      await expect(game.connect(players[0]).join(2, 0, { value: bet[2] })).to.emit(game, 'PlayerJoined')
    })

    it('starts a fresh room when the stake changes, leaving the old one exitable', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.connect(players[0]).join(3, 0, { value: bet[3] })
      await game.setRoomConfig(3, ethers.parseEther('0.02'), true)
      await game.connect(players[1]).join(3, 0, { value: ethers.parseEther('0.02') })

      expect(await game.openRoomOf(3)).to.equal(2)
      await expect(game.connect(players[0]).leave(1)).to.changeEtherBalance(players[0], bet[3])
    })

    it('requests a draw once the room is full', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.connect(players[0]).join(2, 0, { value: bet[2] })
      const tx = game.connect(players[1]).join(2, 1, { value: bet[2] })
      await expect(tx).to.emit(game, 'DrawRequested').withArgs(1, 1, bet[2] * 2n)

      const room = await game.getRoom(1)
      expect(room.status).to.equal(Status.Drawing)
      expect(room.drawingSince).to.equal(await time.latest())
      expect(await game.openRoomOf(2)).to.equal(0)

      await game.connect(players[2]).join(2, 0, { value: bet[2] })
      expect(await game.openRoomOf(2)).to.equal(2)
    })
  })

  describe('leaving', () => {
    it('returns the stake and moves the last player into the empty seat', async () => {
      const { game, players } = await loadFixture(deploy)
      const [a, b, c] = players
      await game.connect(a).join(5, 1, { value: bet[5] })
      await game.connect(b).join(5, 2, { value: bet[5] })
      await game.connect(c).join(5, 3, { value: bet[5] })

      const tx = game.connect(a).leave(1)
      await expect(tx).to.emit(game, 'PlayerLeft').withArgs(1, a.address, 0)
      await expect(tx).to.changeEtherBalances([a, game], [bet[5], -bet[5]])

      const room = await game.getRoom(1)
      expect(room.players).to.deep.equal([c.address, b.address])
      expect(room.characters.map(Number)).to.deep.equal([3, 2])
      expect(await game.hasJoined(1, a.address)).to.equal(false)

      await game.connect(c).leave(1)
      expect((await game.getRoom(1)).players).to.deep.equal([b.address])
    })

    it('lets a player rejoin after leaving', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.connect(players[0]).join(3, 0, { value: bet[3] })
      await game.connect(players[0]).leave(1)
      await game.connect(players[0]).join(3, 5, { value: bet[3] })
      expect((await game.getRoom(1)).characters.map(Number)).to.deep.equal([5])
    })

    it('only works for players in an open room', async () => {
      const { game, players } = await loadFixture(deploy)
      await expect(game.connect(players[0]).leave(1)).to.be.revertedWithCustomError(game, 'RoomNotOpen')
      await game.connect(players[0]).join(2, 0, { value: bet[2] })
      await expect(game.connect(players[1]).leave(1)).to.be.revertedWithCustomError(game, 'NotInRoom')
      await game.connect(players[1]).join(2, 0, { value: bet[2] })
      await expect(game.connect(players[0]).leave(1)).to.be.revertedWithCustomError(game, 'RoomNotOpen')
    })

    it('still works while paused', async () => {
      const { game, players } = await loadFixture(deploy)
      await game.connect(players[0]).join(2, 0, { value: bet[2] })
      await game.pause()
      await expect(game.connect(players[0]).leave(1)).to.changeEtherBalance(players[0], bet[2])
    })
  })

  describe('settling', () => {
    it('pays the seat picked by the random word and keeps the fee', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const { roomId, requestId } = await fill(game, 5, players)
      const pot = bet[5] * 5n
      const fee = pot / 10n

      const tx = settle(coordinator, requestId, 5n * 1000n + 3n)
      await expect(tx).to.emit(game, 'RoomSettled').withArgs(roomId, players[3].address, pot - fee, fee)
      await expect(tx).to.changeEtherBalance(players[3], pot - fee)

      const room = await game.getRoom(roomId)
      expect(room.status).to.equal(Status.Settled)
      expect(room.winner).to.equal(players[3].address)
      expect(await game.accumulatedFees()).to.equal(fee)
      expect(await ethers.provider.getBalance(game)).to.equal(fee)
    })

    it('credits a winner that refuses ETH instead of failing the draw', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const wallet = await ethers.deployContract('Player', [await game.getAddress()])
      await wallet.join(2, 0, { value: bet[2] })
      const requestId = await requestIdOf(game, await game.connect(players[0]).join(2, 1, { value: bet[2] }))
      await wallet.setMode(Mode.Refuse)

      const payout = bet[2] * 2n - (bet[2] * 2n) / 10n
      await expect(settle(coordinator, requestId, 0n))
        .to.emit(game, 'PaymentDeferred')
        .withArgs(await wallet.getAddress(), payout)
      expect((await game.getRoom(1)).status).to.equal(Status.Settled)
      expect(await game.credits(wallet)).to.equal(payout)

      await expect(wallet.claim()).to.be.revertedWithCustomError(game, 'TransferFailed')
      await wallet.setMode(Mode.Accept)
      await expect(wallet.claim()).to.emit(game, 'Claimed').withArgs(await wallet.getAddress(), payout)
      expect(await game.credits(wallet)).to.equal(0)
      expect(await ethers.provider.getBalance(wallet)).to.equal(payout)
    })

    it('caps the gas a winner can burn and credits it instead', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const wallet = await ethers.deployContract('Player', [await game.getAddress()])
      await wallet.setMode(Mode.BurnGas)
      await wallet.join(2, 0, { value: bet[2] })
      const requestId = await requestIdOf(game, await game.connect(players[0]).join(2, 1, { value: bet[2] }))

      await expect(settle(coordinator, requestId, 0n)).to.emit(game, 'PaymentDeferred')
      expect((await game.getRoom(1)).status).to.equal(Status.Settled)
    })

    it('settles a full ten-seat room with a hostile winner inside three quarters of the callback gas limit', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const wallet = await ethers.deployContract('Player', [await game.getAddress()])
      await wallet.setMode(Mode.BurnGas)
      await wallet.join(10, 0, { value: bet[10] })
      let tx!: ContractTransactionResponse
      for (let i = 0; i < 9; i++) tx = await game.connect(players[i]).join(10, i, { value: bet[10] })
      const requestId = await requestIdOf(game, tx)

      const signer = await ethers.getImpersonatedSigner(await coordinator.getAddress())
      await setBalance(signer.address, ethers.parseEther('1'))
      const receipt = await (await game.connect(signer).rawFulfillRandomWords(requestId, [0n])).wait()

      expect((await game.getRoom(1)).status).to.equal(Status.Settled)
      const callbackGas = receipt!.gasUsed - 21_000n
      expect(callbackGas).to.be.lessThan((BigInt(CALLBACK_GAS) * 3n) / 4n)
    })

    it('rejects callbacks from anyone but the coordinator', async () => {
      const { game, players } = await loadFixture(deploy)
      await expect(game.connect(players[0]).rawFulfillRandomWords(1, [1n])).to.be.revertedWithCustomError(game, 'OnlyCoordinatorCanFulfill')
    })

    it('ignores a callback for an unknown request', async () => {
      const { game, coordinator } = await loadFixture(deploy)
      const signer = await ethers.getImpersonatedSigner(await coordinator.getAddress())
      await setBalance(signer.address, ethers.parseEther('1'))
      await expect(game.connect(signer).rawFulfillRandomWords(42, [1n])).not.to.be.reverted
    })
  })

  describe('stalled draws', () => {
    it('refunds every stake once the draw is a day late', async () => {
      const { game, players } = await loadFixture(deploy)
      const { roomId } = await fill(game, 3, players)
      const drawingSince = (await game.getRoom(roomId)).drawingSince

      await expect(game.connect(players[9]).refund(roomId))
        .to.be.revertedWithCustomError(game, 'TooEarly')
        .withArgs(drawingSince + BigInt(24 * HOUR))

      await time.increase(24 * HOUR)
      const tx = game.connect(players[9]).refund(roomId)
      await expect(tx).to.emit(game, 'RoomRefunded').withArgs(roomId, bet[3])
      await expect(tx).to.changeEtherBalances([players[0], players[1], players[2], game], [bet[3], bet[3], bet[3], -bet[3] * 3n])

      expect((await game.getRoom(roomId)).status).to.equal(Status.Refunded)
      await expect(game.refund(roomId)).to.be.revertedWithCustomError(game, 'RoomNotDrawing')
    })

    it('credits refunds a wallet will not accept', async () => {
      const { game, players } = await loadFixture(deploy)
      const wallet = await ethers.deployContract('Player', [await game.getAddress()])
      await wallet.join(2, 0, { value: bet[2] })
      await game.connect(players[0]).join(2, 1, { value: bet[2] })
      await wallet.setMode(Mode.Refuse)

      await time.increase(24 * HOUR)
      await expect(game.refund(1)).to.emit(game, 'PaymentDeferred').withArgs(await wallet.getAddress(), bet[2])
      expect(await game.credits(wallet)).to.equal(bet[2])
    })

    it('ignores the original answer if it turns up after a refund', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const { roomId, requestId } = await fill(game, 2, players)
      await time.increase(24 * HOUR)
      await game.refund(roomId)

      await expect(settle(coordinator, requestId, 0n)).not.to.emit(game, 'RoomSettled')
      expect((await game.getRoom(roomId)).status).to.equal(Status.Refunded)
    })

    it('lets the owner re-request a slow draw, and only the new answer counts', async () => {
      const { game, coordinator, players } = await loadFixture(deploy)
      const { roomId, requestId } = await fill(game, 2, players)

      await expect(game.retryDraw(roomId)).to.be.revertedWithCustomError(game, 'TooEarly')
      await time.increase(HOUR)
      const retried = await requestIdOf(game, await game.retryDraw(roomId))
      expect(retried).to.not.equal(requestId)
      expect((await game.getRoom(roomId)).requestId).to.equal(retried)

      await expect(settle(coordinator, requestId, 0n)).not.to.emit(game, 'RoomSettled')
      await expect(settle(coordinator, retried, 1n)).to.emit(game, 'RoomSettled').withArgs(roomId, players[1].address, (bet[2] * 18n) / 10n, bet[2] / 5n)
    })

    it('does not let retries push back the refund deadline', async () => {
      const { game, players } = await loadFixture(deploy)
      const { roomId } = await fill(game, 2, players)
      for (let i = 0; i < 23; i++) {
        await time.increase(HOUR)
        await game.retryDraw(roomId)
      }
      await time.increase(HOUR)
      await expect(game.refund(roomId)).to.emit(game, 'RoomRefunded')
    })

    it('still refunds while paused', async () => {
      const { game, players } = await loadFixture(deploy)
      const { roomId } = await fill(game, 2, players)
      await game.pause()
      await time.increase(24 * HOUR)
      await expect(game.refund(roomId)).to.emit(game, 'RoomRefunded')
    })
  })

  describe('claims, nicknames and fees', () => {
    it('refuses an empty claim', async () => {
      const { game, players } = await loadFixture(deploy)
      await expect(game.connect(players[0]).claim()).to.be.revertedWithCustomError(game, 'NothingToClaim')
    })

    it('bounds nickname length', async () => {
      const { game, players } = await loadFixture(deploy)
      const player = game.connect(players[0])
      await expect(player.setNickname('')).to.be.revertedWithCustomError(game, 'InvalidNickname')
      await expect(player.setNickname('x'.repeat(25))).to.be.revertedWithCustomError(game, 'InvalidNickname')
      await expect(player.setNickname('x'.repeat(24))).to.emit(game, 'NicknameSet').withArgs(players[0].address, 'x'.repeat(24))
      expect(await game.nicknameOf(players[0].address)).to.equal('x'.repeat(24))
    })

    it('withdraws accumulated fees to any address and nothing more', async () => {
      const { game, coordinator, owner, players } = await loadFixture(deploy)
      await expect(game.withdrawFees(owner.address)).to.be.revertedWithCustomError(game, 'NoFees')

      const settled = await fill(game, 2, players)
      await settle(coordinator, settled.requestId, 0n)
      await game.connect(players[5]).join(3, 0, { value: bet[3] })

      const fee = (bet[2] * 2n) / 10n
      const treasury = players[18]
      await expect(game.withdrawFees(treasury.address)).to.changeEtherBalance(treasury, fee)
      expect(await game.accumulatedFees()).to.equal(0)
      expect(await ethers.provider.getBalance(game)).to.equal(bet[3])
    })
  })
})
