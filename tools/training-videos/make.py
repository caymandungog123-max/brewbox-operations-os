"""The training videos shown on the back office's How to handle orders tab.

Every screen is demo data (Juan Demo, Rider Demo, TBB-DEMO refs). Button words match the
back office and rider app as of Dec 2026; when a button is renamed, change it here and run:

    python3 tools/training-videos/make.py            # all videos
    python3 tools/training-videos/make.py dine-in    # one video

Output: website/assets/vid/training/<name>.mp4 and <name>.jpg (poster).
"""
import os, sys
from render import make_video

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'website', 'assets', 'vid', 'training')
TABS = ['Orders', 'Reports & printing', 'Deliveries', 'Customers & points', 'Menu & prices', 'Store settings', 'How to handle orders']


def bo(tab, body, width=820, **kw):
    return dict(title='Back office', tabs=TABS, tab=tab, body=body, width=width, **kw)


def order(ref, kind, who, when, pay, status, lines, total, btns, extra=(), new=False, ring=None, notes=None, tail=()):
    label = {'dine': 'DINE-IN · TABLE 5', 'take': 'TAKE-OUT', 'deliv': 'DELIVERY'}[kind]
    body = []
    if new: body.append(('new', 'NEW ORDER'))
    body += [('ref', ref, kind, label, when), ('pills', pay + [(status, 'new' if status == 'NEW' else 'ready' if status == 'READY' else 'n')], 'pay'),
             ('who', who, '0900 000 0000'), ('lines', lines)]
    body += list(extra)
    if notes: body.append(('banner', 'Note: ' + notes, 'note'))
    body += [('total', 'Total', total), ('btns', btns)] + list(tail)
    opts = {'id': 'card'}
    if new: opts.update(fill='#FFFBEA', ring='#3F6421')
    if ring: opts['ring'] = ring
    return ('card', body, opts)


DRINKS = [('1', 'Spanish Latte', '16 oz · Iced · Less sugar'), ('1', 'Sikwate Latte', '12 oz · Hot')]
PASTA = [('1', 'Bulad Pasta', None), ('2', 'Spanish Latte', '16 oz · Iced')]
COUNTER = [('PAY AT COUNTER', 'wait'), ('CASH', 'n')]
PAIDQR = [('PAID', 'ok'), ('MAYA', 'n')]
DANGER = ('btns', [('cxl-link', 'Cancel this order…', 'link')])

# ---------------------------------------------------------------- 1. store settings
def settings(on=(), scroll=None):
    t = lambda i: i in on
    return bo('Store settings', [('card', [
        ('h', 'Store settings', 28),
        ('toggle', 'online', 'Accept online orders', 'Turn off to pause ordering (customers can still browse the menu).', t('online')),
        ('toggle', 'dine', 'Dine-in', 'Customers can order to eat in the store, with an optional table number.', t('dine')),
        ('toggle', 'take', 'Take-out', 'Customers pick up their order at the counter.', t('take')),
        ('toggle', 'deliv', 'Delivery', 'Riders bring orders to customers, who can follow them live. Customers tap their barangay for a fixed fee.', t('deliv')),
        ('box', [
            ('toggle', 'near', 'Give to the nearest rider first', 'OFF: every free On-duty rider sees a new delivery and the first to accept gets it.', t('near')),
            ('box', [('p', 'Delivery rates by barangay', '#182D09', 17, 'ExtraBold'),
                     ('row', [('field', 'z1', 'Barangay', 'Upper Jasaan (demo)'), ('field', 'z1fee', 'Fee (₱)', '30')]),
                     ('btns', [('zadd', '+ ADD LOCATION', 'primary')])], {'fill': '#FFFFFF'}),
            ('btns', [('pin', 'USE THIS DEVICE’S LOCATION', 'primary')]),
        ]),
        ('toggle', 'online_pay', 'Accept online payment (Maya · QR Ph · cards)', 'Only works after the LIVE Maya keys are saved in the Payments tab.', t('online_pay')),
        ('toggle', 'cash', 'Pay at the counter', 'Customers order now and pay when they get their order.', t('cash')),
        ('btns', [('save', 'SAVE SETTINGS', 'primary')]),
    ], {'id': 'card'})], scroll=scroll)

S = ['online', 'dine', 'take', 'deliv', 'cash']
VIDEOS = {}
VIDEOS['setup-order-types'] = dict(
    kicker='SET UP · OWNER OR MANAGER', title='Turn on dine-in, take-out and delivery',
    sub='Store settings tab. Choose which order types customers see at checkout, set delivery fees and how customers pay.',
    end='Order types are set.', endsub='Customers now see only the order types you turned on when they check out.',
    steps=[
        dict(screen=settings(), look='card', caption='Open Store settings in the top menu. These switches decide what customers can pick at checkout.'),
        dict(screen=settings(), tap='online', caption='Turn on Accept online orders. When it is off, customers can look at the menu but nobody can order.'),
        dict(screen=settings(S[:1]), tap='dine', caption='Turn on Dine-in so customers can order to eat here. They can type their table number.'),
        dict(screen=settings(S[:2]), tap='take', caption='Turn on Take-out for pick-up orders. The customer collects the order at the counter.'),
        dict(screen=settings(S[:3]), tap='deliv', caption='Turn on Delivery only when a rider or the store can deliver today. The delivery options open below.'),
        dict(screen=settings(S[:4]), tap='zadd', caption='Add each barangay you deliver to with its fee. Customers tap their barangay and pay that fee. Fees save by themselves.'),
        dict(screen=settings(S[:4]), tap='pin', caption='Stand inside the store and tap USE THIS DEVICE’S LOCATION. Riders start from this pin and customers see it on the map.'),
        dict(screen=settings(S[:4]), tap='cash', caption='Turn on Pay at the counter if customers may pay cash or QR when they get the order.'),
        dict(screen=settings(S), tap='save', caption='Nothing changes until you tap SAVE SETTINGS. Check the switches once more, then save.'),
        dict(screen=settings(S), tip=True, caption='Out of a drink or the kitchen is full? Turn off Accept online orders for a while, then save. Turn it back on when you are ready.'),
    ])

# ---------------------------------------------------------------- 2. orders screen at start of shift
def kdsbar(big=False, auto=False, alarm=False, sound=True):
    body = []
    if alarm:
        body.append(('card', [('p', 'New order · TBB-DEMO1 · Juan Demo', '#FFFFFF', 22, 'ExtraBold'),
                              ('btns', [('stop', 'GOT IT — STOP ALARM', 'default')])], {'fill': '#B3261E', 'pad': 16}))
    if not sound:
        body.append(('banner', 'Order sound is off. Tap anywhere on this page (or the button) to turn it on.', 'warn', 'soundbox'))
        body.append(('btns', [('sound', 'TURN ON ORDER SOUNDS', 'primary')]))
    body.append(('card', [
        ('toggle', 'big', 'Big order cards', None, big),
        ('toggle', 'auto', 'Print new orders automatically on this device', None, auto),
        ('btns', [('kds1', 'OPEN KDS1 · BAR (ALL ITEMS)', 'default'), ('kds2', 'OPEN KDS2 · KITCHEN (FOOD)', 'default')]),
        ('btns', [('pair', 'PAIR PRINTER', 'default'), ('test', 'TEST PRINT', 'ghost')]),
    ], {'pad': 16, 'id': 'bar'}))
    body.append(('card', [('p', 'Today · Completed · Cancelled orders · In progress · Unpaid · All', '#182D09', 16, 'Bold'),
                          ('p', 'Live · new orders chime and appear here automatically.', None, 15)], {'pad': 16, 'id': 'filters'}))
    return bo('Orders', body)

VIDEOS['start-of-shift'] = dict(
    kicker='EVERY SHIFT · 1 MINUTE', title='Get the Orders screen ready',
    sub='Do this when you open the back office on the counter tablet: sound on, big cards, printer, kitchen screens.',
    end='The tablet is ready for orders.', endsub='Keep the Orders tab open all shift. New orders ring and appear by themselves.',
    steps=[
        dict(screen=kdsbar(sound=False), tap='sound', caption='Sign in, open Orders, and tap TURN ON ORDER SOUNDS. Without sound you will miss new orders.'),
        dict(screen=kdsbar(), tap='big', caption='Turn on Big order cards so the team can read orders from a distance.'),
        dict(screen=kdsbar(big=True), tap='pair', caption='Using the Bluetooth printer? Tap PAIR PRINTER once on this tablet, then TEST PRINT.'),
        dict(screen=kdsbar(big=True), tap='auto', caption='Turn on Print new orders automatically. Every new order then prints a kitchen ticket by itself.'),
        dict(screen=kdsbar(big=True, auto=True), tap='kds1', caption='On the bar screen, open KDS1 (all items). On the kitchen screen, open KDS2 (food only).'),
        dict(screen=kdsbar(big=True, auto=True, alarm=True), tap='stop', caption='When a new order rings, tap GOT IT — STOP ALARM and look at the yellow NEW ORDER card.'),
        dict(screen=kdsbar(big=True, auto=True), look='filters', tip=True, caption='Today shows open orders only. Finished orders move to Completed. Pick a day on the calendar to see older orders.'),
    ])

# ---------------------------------------------------------------- 3. dine-in
def dine(stage, paid=False, new=False):
    pay = [('PAID', 'ok'), ('CASH', 'n')] if paid else COUNTER
    st = {'new': 'NEW', 'prep': 'PREPARING', 'ready': 'READY', 'done': 'COMPLETED'}[stage]
    btn = {'new': [('start', 'START PREPARING', 'primary')], 'prep': [('ready', 'MARK READY', 'primary')],
           'ready': [('done', 'COMPLETE', 'primary')], 'done': []}[stage]
    if not paid and stage != 'done': btn.append(('paid', 'MARK PAID', 'default'))
    btn.append(('chat', 'CHAT', 'default'))
    if stage != 'done': btn += [('totake', 'MAKE IT TAKE-OUT', 'ghost'), ('cont', '+ CONTAINERS', 'ghost')]
    btn.append(('slip', 'PRINT SLIP', 'ghost'))
    extra = [('banner', 'Customer pays with ₱500. Prepare ₱115 change.', 'warn')] if not paid and stage != 'done' else []
    timer = [('pills', [('PREPARING · 4 MIN', 'ok' if stage == 'prep' else 'n')])] if stage == 'prep' else []
    return bo('Orders', [order('TBB-DEMO1', 'dine', 'Juan Demo', '6:41 PM', pay, st, DRINKS, '₱385', btn, extra + timer, new=new and stage == 'new',
                               tail=[DANGER] if stage != 'done' else [])])

VIDEOS['dine-in'] = dict(
    kicker='ORDERS TAB · DINE-IN', title='Handle a dine-in order',
    sub='From the new order ringing to serving it at the table. Buttons in the order you tap them.',
    end='Dine-in order done.', endsub='START PREPARING, MARK READY, serve, COMPLETE. Mark paid only when you have the money.',
    steps=[
        dict(screen=dine('new', new=True), look='card', caption='A dine-in order shows the table number at the top. Read the items and any request like Less sugar.'),
        dict(screen=dine('new', new=True), look='pay', caption='Check the payment first. PAY AT COUNTER means the customer still pays you. PAID means it is already paid online.'),
        dict(screen=dine('new', new=True), tap='start', caption='Tap START PREPARING. The customer sees it on their phone and the timer starts.'),
        dict(screen=dine('prep'), tap='ready', caption='When every item is made, tap MARK READY. The customer’s phone buzzes.'),
        dict(screen=dine('ready'), tap='paid', caption='Customer paid at the counter? Tap MARK PAID only after the cash or QR payment is in your hand.'),
        dict(screen=dine('ready', paid=True), tap='done', caption='Serve it to table 5, then tap COMPLETE. The order moves to Completed.'),
        dict(screen=dine('ready', paid=True), look='card', tip=True, caption='Customer wants to bring it home instead? Tap MAKE IT TAKE-OUT before you serve it, and add containers if needed.'),
    ])

# ---------------------------------------------------------------- 4. take-out / pick-up
def take(stage, paid=False, qr=False):
    pay = PAIDQR if paid else ([('CHECK QR PAYMENT', 'wait'), ('QR PH', 'n')] if qr else COUNTER)
    st = {'new': 'NEW', 'prep': 'PREPARING', 'ready': 'READY'}[stage]
    btn = {'new': [('start', 'START PREPARING', 'primary')], 'prep': [('ready', 'MARK READY', 'primary')], 'ready': [('done', 'COMPLETE', 'primary')]}[stage]
    if not paid: btn.append(('paid', 'MARK PAID', 'default'))
    btn += [('chat', 'CHAT', 'default'), ('cont', '+ CONTAINERS', 'ghost'), ('slip', 'PRINT SLIP', 'ghost')]
    extra = [('banner', 'QR payment ref: 4821 0093 (demo) · check it in your Maya app, then MARK PAID', 'info', 'qr')] if qr and not paid else []
    return bo('Orders', [order('TBB-DEMO2', 'take', 'Maria Sample', '7:02 PM', pay, st, PASTA, '₱420', btn, extra, new=stage == 'new', tail=[DANGER])])

VIDEOS['take-out'] = dict(
    kicker='ORDERS TAB · TAKE-OUT / PICK-UP', title='Handle a take-out (pick-up) order',
    sub='The customer orders on the app and picks it up at the counter. They show you their order number.',
    end='Take-out order done.', endsub='Hand it over only to the person who shows the same order number.',
    steps=[
        dict(screen=take('new', qr=True), look='pay', caption='CHECK QR PAYMENT means the customer paid by QR and typed a reference. It is not confirmed yet.'),
        dict(screen=take('new', qr=True), look='qr', caption='Open your Maya app and find a payment with the same amount and reference number.'),
        dict(screen=take('new', qr=True), tap='paid', caption='Found it? Tap MARK PAID. Not found? Do not mark paid. Ask the customer in CHAT or call them.'),
        dict(screen=take('new', paid=True), tap='start', caption='Tap START PREPARING.'),
        dict(screen=take('prep', paid=True), tap='cont', caption='Need extra cups, bags or boxes? Tap + CONTAINERS. They show on the customer’s order with their price.'),
        dict(screen=take('prep', paid=True), tap='ready', caption='Pack everything, then tap MARK READY. The customer’s phone buzzes: “Your order is ready.”'),
        dict(screen=take('ready', paid=True), tap='done', caption='The customer shows order number TBB-DEMO2. Check it matches, hand it over, then tap COMPLETE.'),
    ])

# ---------------------------------------------------------------- 5. delivery in the back office
def dlv(stage, picked=None):
    st = {'new': 'NEW', 'prep': 'PREPARING', 'ready': 'READY'}[stage if stage in ('new', 'prep') else 'ready']
    stg = {'new': 'NEEDS A RIDER', 'prep': 'NEEDS A RIDER', 'ring': 'ASSIGNED · STORE PREPARING', 'acc': 'ASSIGNED · STORE PREPARING',
           'ready': 'ASSIGNED · READY FOR PICKUP', 'tostore': 'RIDER GOING TO STORE', 'has': 'RIDER HAS THE ORDER', 'out': 'ON THE WAY'}[stage]
    box = [('p', 'Purok 3, Upper Jasaan (demo) · Landmark: near the chapel', '#182D09', 16, 'Bold'),
           ('pills', [(stg, 'n'), ('FEE ₱30', 'n')], 'stage')]
    if stage in ('new', 'prep'):
        box += [('p', 'Who will deliver this?', '#182D09', 16, 'ExtraBold'),
                ('btns', [('store', 'Store will deliver', 'default')]),
                ('p', 'Riders with the app (tap one, their phone rings)', None, 14),
                ('btns', [('rider', 'Rider Demo · On duty', 'ghost'), ('rider2', 'Rider Two · Off duty', 'ghost')]),
                ('banner', 'Ringing every free On-duty rider. The first to accept gets it.', 'warn', 'auto')]
    elif stage == 'ring':
        box += [('banner', 'Ringing Rider — waiting for them to ACCEPT (moves to the next rider after 3 min)', 'warn', 'ringing'),
                ('btns', [('change', 'CHANGE WHO DELIVERS', 'ghost'), ('call', 'CALL RIDER', 'ghost')])]
    else:
        box += [('p', 'Rider Demo' + (' · Rider GPS 10 sec ago' if stage == 'out' else ''), '#182D09', 16, 'Bold'),
                ('btns', [('call', 'CALL RIDER', 'ghost')] + ([('photo', 'ORDER PHOTO', 'ghost')] if stage == 'out' else []))]
    btn = {'new': [('start', 'START PREPARING', 'primary')], 'prep': [('ready', 'MARK READY', 'primary')],
           'ring': [('ready', 'MARK READY', 'primary')], 'acc': [('ready', 'MARK READY', 'primary')]}.get(stage, [])
    if stage == 'out': btn.append(('mdel', 'MARK DELIVERED', 'ghost'))
    btn += [('chat', 'CHAT', 'default'), ('slip', 'PRINT SLIP', 'ghost')]
    extra = [('box', box, {'fill': '#EEF4FA', 'pad': 14, 'id': 'dbox'})]
    if stage in ('ready', 'tostore', 'has'): extra.insert(0, ('banner', 'Customer pays with ₱500. Prepare ₱55 change for the rider.', 'warn', 'change$'))
    return bo('Orders', [order('TBB-DEMO3', 'deliv', 'Pedro Test', '7:15 PM', COUNTER, st, [('1', 'Bulad Pasta', None), ('1', 'Spanish Latte', '16 oz · Iced')],
                               '₱445', btn, extra, new=stage == 'new')])

VIDEOS['delivery'] = dict(
    kicker='ORDERS TAB · DELIVERY', title='Handle a delivery order',
    sub='What the counter does while the rider brings the order to the customer.',
    end='Delivery handled.', endsub='The rider’s DELIVERED button finishes the order. You only watch the stage and hand over the order.',
    steps=[
        dict(screen=dlv('new'), look='dbox', caption='A delivery card has a blue box with the address, landmark, fee and who delivers.'),
        dict(screen=dlv('new'), tap='start', caption='Tap START PREPARING, the same as any order.'),
        dict(screen=dlv('prep'), look='auto', caption='You do not have to pick a rider. Every free On-duty rider is rung, and the first to accept gets it.'),
        dict(screen=dlv('prep'), tap='rider', caption='Want a certain rider? Tap their name. Only their phone rings.'),
        dict(screen=dlv('ring'), look='ringing', caption='The card says it is ringing the rider. If they do not accept in 3 minutes, it moves to the next rider by itself.'),
        dict(screen=dlv('acc'), tap='ready', caption='Rider accepted and the order is packed? Tap MARK READY so the rider can pick it up.'),
        dict(screen=dlv('ready'), look='change$', caption='Customer pays cash? Prepare the change for the rider before they arrive.'),
        dict(screen=dlv('has'), look='stage', caption='Hand the order to the rider. The stage changes by itself: Rider going to store, Rider has the order, On the way.'),
        dict(screen=dlv('out'), look='dbox', caption='On the way: the customer and the Deliveries tab map show the rider live.'),
        dict(screen=dlv('out'), look='card', tip=True, caption='The rider taps DELIVERED and the order completes by itself. Use MARK DELIVERED only if the rider’s phone fails.'),
    ])

# ---------------------------------------------------------------- 6. rider app
def rider(stage, width=560):
    head = [('card', [('row', [('p', 'Rider Demo', '#182D09', 20, 'ExtraBold'),
                               ('btns', [('duty', 'GO OFF DUTY' if stage != 'off' else 'GO ON DUTY', 'default' if stage != 'off' else 'ok', 'full')])]),
                      ('p', 'You’re On duty. The next delivery comes to you automatically with a sound. Keep this page open.' if stage != 'off'
                       else 'You’re Off duty. Tap GO ON DUTY and new deliveries come to you automatically, with a sound.', None, 15)], {'pad': 16, 'id': 'dutycard'})]
    if stage == 'off':
        return dict(title='Rider app', tabs=[], width=width, body=head)
    info = [('p', 'TBB-DEMO3 · Pedro Test', '#182D09', 20, 'ExtraBold'), ('p', 'Purok 3, Upper Jasaan (demo) · near the chapel', None, 16),
            ('p', '1 × Bulad Pasta · 1 × Spanish Latte', None, 15)]
    acts = {
        'pool': [('btns', [('accept', 'ACCEPT DELIVERY', 'go', 'full')])],
        'acc': [('banner', 'The store is preparing this. We’ll ring you when it’s ready.', 'warn'), ('btns', [('tostore', 'ON MY WAY TO THE STORE', 'primary', 'full')])],
        'wait': [('banner', 'Still being prepared. Pick it up once the store marks it ready.', 'warn')],
        'ready': [('btns', [('picked', 'I PICKED UP THE ORDER', 'primary', 'full')])],
        'photo': [('btns', [('photo', 'TAKE A PHOTO OF THE ORDER', 'ghost', 'full')]), ('p', 'The customer feels at ease when they see their order. You can skip this.', None, 14),
                  ('btns', [('go', 'GOING TO PEDRO', 'go', 'full')])],
        'go': [('btns', [('photo', 'PHOTO SENT · TAKE AGAIN', 'ghost', 'full')]), ('btns', [('go', 'GOING TO PEDRO', 'go', 'full')]),
               ('p', 'Tap when you leave the store. Pedro will see you on the map and your delivery time starts.', None, 14)],
        'out': [('banner', 'Arrive by 7:48 PM · the promised time for this trip.', 'info'), ('btns', [('arrived', 'I’VE ARRIVED', 'ghost', 'full')]),
                ('toggle', 'cash', 'I collected ₱500 cash', None, False), ('btns', [('delivered', 'DELIVERED', 'ok', 'full')])],
        'here': [('toggle', 'cash', 'I collected ₱500 cash', None, False), ('btns', [('delivered', 'DELIVERED', 'ok', 'full')])],
        'cash': [('toggle', 'cash', 'I collected ₱500 cash', None, True), ('btns', [('delivered', 'DELIVERED', 'ok', 'full')])],
    }[stage]
    return dict(title='Rider app', tabs=[], width=width, body=head + [('card', info + acts, {'pad': 18 if width > 400 else 14, 'id': 'job'})])

VIDEOS['rider-app'] = dict(
    kicker='RIDER APP · FOR RIDERS', title='Deliver an order with the rider app',
    sub='Every tap a rider makes, from going on duty to DELIVERED. Each tap tells the store and the customer.',
    end='Delivered.', endsub='One delivery at a time. The next one rings as soon as you tap DELIVERED.',
    steps=[
        dict(screen=rider('off'), tap='duty', caption='Open the rider app and tap GO ON DUTY. Keep the app open so deliveries can ring.'),
        dict(screen=rider('pool'), tap='accept', caption='A new delivery rings. Read the address, then tap ACCEPT DELIVERY. The first rider to accept gets it.'),
        dict(screen=rider('acc'), tap='tostore', caption='Tap ON MY WAY TO THE STORE when you leave for the store.'),
        dict(screen=rider('wait'), look='job', caption='Still being prepared? Wait. The button to pick up appears once the store taps MARK READY.'),
        dict(screen=rider('ready'), tap='picked', caption='Check the order and the change, then tap I PICKED UP THE ORDER.'),
        dict(screen=rider('photo'), tap='photo', caption='Take a photo of the packed order. The customer sees it. You can skip this.'),
        dict(screen=rider('go'), tap='go', caption='Tap GOING TO (customer name) as you leave. The customer sees you on the map and the trip time starts.'),
        dict(screen=rider('out'), tap='arrived', caption='Tap I’VE ARRIVED the moment you reach the customer.'),
        dict(screen=rider('here'), tap='cash', caption='Cash order? Collect the money, then tick I collected the cash.'),
        dict(screen=rider('cash'), tap='delivered', caption='Hand over the order and tap DELIVERED. The order completes in the back office by itself.'),
    ])

# ---------------------------------------------------------------- 7. store delivers / rider without the app
def storedlv(stage):
    box = [('p', 'Purok 3, Upper Jasaan (demo)', '#182D09', 16, 'Bold'),
           ('pills', [({'pick': 'NEEDS A RIDER', 'set': 'STORE DELIVERY · READY TO GO', 'out': 'ON THE WAY', 'got': 'ON THE WAY'}[stage], 'n')], 'stage')]
    if stage == 'pick':
        box += [('p', 'Who will deliver this?', '#182D09', 16, 'ExtraBold'), ('btns', [('store', 'Store will deliver', 'default')]),
                ('p', 'Riders with the app (tap one, their phone rings)', None, 14), ('btns', [('rider', 'Rider Demo · on a delivery', 'ghost')])]
    else:
        inner = [('p', 'The store is delivering this. The customer sees “Our store team” and an estimated arrival. Riders’ alerts are off.', '#4A3B2C', 15, 'SemiBold')]
        if stage == 'set':
            inner += [('row', [('field', 'eta', 'Trip time', '~15 min trip'), ('btns', [('out', 'ON THE WAY', 'primary')])])]
        else:
            if stage == 'got': inner.append(('banner', 'The customer tapped “I received my order” at 7:41 PM. Tap DELIVERED once you have the cash.', 'ok', 'got'))
            inner += [('btns', [('left', 'LEFT 7:26 PM · ~15 MIN', 'default'), ('done', 'DELIVERED', 'primary')])]
        box.append(('box', inner, {'fill': '#FBF3E2', 'pad': 12, 'id': 'offbox'}))
    return bo('Orders', [order('TBB-DEMO4', 'deliv', 'Ana Demo', '7:10 PM', COUNTER, 'READY', [('2', 'Sikwate Latte', '12 oz · Hot')], '₱290',
                               [('chat', 'CHAT', 'default'), ('slip', 'PRINT SLIP', 'ghost')], [('box', box, {'fill': '#EEF4FA', 'pad': 14, 'id': 'dbox'})])])

VIDEOS['store-delivery'] = dict(
    kicker='ORDERS TAB · STORE DELIVERY', title='When the store delivers the order',
    sub='All riders busy and a team member delivers instead? The counter taps the delivery steps.',
    end='Store delivery done.', endsub='ON THE WAY when they leave, DELIVERED when the cash is back.',
    steps=[
        dict(screen=storedlv('pick'), tap='store', caption='All riders busy? Under Who will deliver this, tap Store will deliver. Only the Owner sees it unless the Owner lets the team use it.'),
        dict(screen=storedlv('set'), look='offbox', caption='Riders stop ringing for this order. The customer sees “Our store team” as the rider.'),
        dict(screen=storedlv('set'), tap='out', caption='Pick about how long the trip takes, then tap ON THE WAY when the order leaves the store.'),
        dict(screen=storedlv('got'), look='got', caption='The customer can tap “I received my order”. You see it on the card.'),
        dict(screen=storedlv('got'), tap='done', caption='When the delivery person is back with the cash, tap DELIVERED.'),
    ])

# ---------------------------------------------------------------- 8. payments and cancelling
def cxl(stage):
    card = take('new', qr=False) if stage in ('cash', 'link') else None
    if stage in ('cash', 'link'):
        body = bo('Orders', [order('TBB-DEMO5', 'take', 'Juan Demo', '7:30 PM', COUNTER, 'NEW', DRINKS, '₱385',
                                   [('start', 'START PREPARING', 'primary'), ('paid', 'MARK PAID', 'default'), ('chat', 'CHAT', 'default')],
                                   [('banner', 'Customer pays with ₱1,000. Prepare ₱615 change.', 'warn', 'cash$')],
                                   tail=[DANGER] if stage == 'cash' else [('btns', [('close', 'Close', 'link')]), ('btns', [('cancel', 'CANCEL ORDER', 'ghost')])])])
        return body
    why = ['Customer changed their mind', 'Customer did not pay / did not show up', 'Item out of stock', 'Wrong or duplicate order', 'Test order', 'Other']
    if stage in ('why', 'picked'):
        chips = [('w%d' % i, w, 'primary' if (stage == 'picked' and i == 2) else 'ghost') for i, w in enumerate(why)]
        body = [('h', 'Cancel order TBB-DEMO5?', 26), ('p', 'Juan Demo · ₱385 · 1× Spanish Latte, 1× Sikwate Latte', None, 15),
                ('p', 'Why is it being cancelled? (required)', '#182D09', 17, 'ExtraBold'), ('btns', chips),
                ('field', 'det', 'Details', 'Out of Sikwate tonight (demo)' if stage == 'picked' else ''),
                ('banner', 'Cancelling does not move any money.', 'warn', 'money'),
                ('btns', [('next', 'NEXT', 'primary'), ('keep', 'KEEP THE ORDER', 'ghost')])]
    else:
        body = [('h', 'Are you sure?', 26), ('p', 'Cancel TBB-DEMO5 · Item out of stock · Out of Sikwate tonight (demo)', '#182D09', 17, 'Bold'),
                ('p', 'This can’t be undone from the KDS.', None, 14),
                ('btns', [('yes', 'YES, CANCEL TBB-DEMO5', 'red'), ('back', 'GO BACK', 'ghost'), ('keep2', 'KEEP THE ORDER', 'ghost')])]
    return bo('Orders', [('card', body, {'id': 'dlg', 'ring': '#B3261E'})], width=760)

VIDEOS['cancel'] = dict(
    kicker='ORDERS TAB · WHEN SOMETHING GOES WRONG', title='Cancel an order the right way',
    sub='Cancelling needs a reason and a second tap. It never refunds money.',
    end='Order cancelled.', endsub='The reason is saved on the order and in the Activity log. Refunds are only for the Owner.',
    steps=[
        dict(screen=cxl('cash'), look='cash$', tip=True, caption='Before cancelling, try CHAT or call the customer. Many problems are fixed with one message.'),
        dict(screen=cxl('cash'), tap='cxl-link', caption='Still need to cancel? At the bottom of the card, tap Cancel this order… It is kept apart so nobody taps it by mistake.'),
        dict(screen=cxl('link'), tap='cancel', caption='Tap CANCEL ORDER.'),
        dict(screen=cxl('why'), tap='w2', caption='Pick the reason. It is required. Add a short detail so the Owner understands later.'),
        dict(screen=cxl('picked'), look='money', caption='Read the money note. If the order was already PAID, cancelling does NOT refund it. Tell the Owner.'),
        dict(screen=cxl('picked'), tap='next', caption='Tap NEXT.'),
        dict(screen=cxl('sure'), tap='yes', caption='Check it is the right order number, then tap YES, CANCEL. The customer is told right away.'),
    ])

# ---------------------------------------------------------------- 9. kitchen screens
def kds(st, food_done=False, station=1):
    items = [('1', 'Bulad Pasta', None), ('2', 'Spanish Latte', '16 oz · Iced')] if station == 1 else [('1', 'Bulad Pasta', None)]
    if st == 'new': b = [('kstart', 'START', 'primary', 'full')]
    elif station == 2: b = [('food', 'FOOD DONE', 'ok', 'full')]
    else: b = [('kready', 'READY', 'ok', 'full')]
    pills = [('DINE-IN · TABLE 5', 'dine')] + ([('FOOD READY', 'ok')] if food_done else [])
    title = 'KDS1 · Bar (all items)' if station == 1 else 'KDS2 · Kitchen (food)'
    return dict(title=title, tabs=[], width=560, body=[('card', [('p', 'TBB-DEMO6 · Juan Demo · 6 min', '#182D09', 22, 'ExtraBold'), ('pills', pills, 'kp'),
                                                                  ('lines', items), ('btns', b)], {'id': 'kcard', 'pad': 18})])

VIDEOS['kitchen-screens'] = dict(
    kicker='BAR AND KITCHEN SCREENS', title='Use the kitchen screens (KDS)',
    sub='KDS1 at the bar shows every item. KDS2 in the kitchen shows only food.',
    end='Kitchen screens done.', endsub='The Orders tab updates by itself when the bar taps READY.',
    steps=[
        dict(screen=kds('new'), tap='kstart', caption='Bar screen (KDS1): tap START when you begin the order. The customer sees Preparing.'),
        dict(screen=kds('prep', station=2), tap='food', caption='Kitchen screen (KDS2) shows only food. Tap FOOD DONE when the food is plated.'),
        dict(screen=kds('prep', food_done=True), look='kp', caption='The bar screen now shows FOOD READY, so the bar knows the food is waiting.'),
        dict(screen=kds('prep', food_done=True), tap='kready', caption='Drinks done too? Tap READY. The customer’s phone buzzes and the Orders tab shows READY.'),
        dict(screen=kds('prep', food_done=True), look='kcard', tip=True, caption='Tapped by mistake? Tap UNDO right away, at the top of the screen.'),
    ])

# the same rider lesson, upright for the rider app on a phone
_rv = VIDEOS['rider-app']
VIDEOS['rider-app-phone'] = dict(_rv, portrait=True, kicker='RIDER APP', sub='Every tap from going on duty to DELIVERED. Each tap tells the store and the customer.', endsub='Watch again anytime under How to deliver on this page.', steps=[
    dict(s, screen=rider(st, width=340)) for s, st in zip(_rv['steps'], ['off', 'pool', 'acc', 'wait', 'ready', 'photo', 'go', 'out', 'here', 'cash'])])

ORDER = ['start-of-shift', 'setup-order-types', 'dine-in', 'take-out', 'delivery', 'rider-app', 'store-delivery', 'kitchen-screens', 'cancel']

FOR = {'start-of-shift': 'Everyone at the counter', 'setup-order-types': 'Owner or manager', 'dine-in': 'Counter and bar',
       'take-out': 'Counter and bar', 'delivery': 'Counter', 'rider-app': 'Riders', 'store-delivery': 'Counter',
       'kitchen-screens': 'Bar and kitchen', 'cancel': 'Counter'}


def lesson_list(lengths):
    import json
    out = []
    for nm in ORDER:
        v = VIDEOS[nm]
        out.append(dict(id=nm, title=v['title'], sub=v['sub'], who=FOR[nm], secs=round(lengths.get(nm, 0)),
                        steps=[s['caption'] for s in v['steps'] if not s.get('tip')],
                        tips=[s['caption'] for s in v['steps'] if s.get('tip')]))
    with open(os.path.join(OUT, 'lessons.json'), 'w') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    import json
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or ORDER + ['rider-app-phone']
    lengths = {}
    lj = os.path.join(OUT, 'lessons.json')
    if os.path.exists(lj):
        lengths = {x['id']: x['secs'] for x in json.load(open(lj))}
    for nm in names:
        path, secs = make_video(nm, VIDEOS[nm], OUT)
        if nm in ORDER: lengths[nm] = secs
        print('%-18s %5.1fs %6.0f KB' % (nm, secs, os.path.getsize(path) / 1024))
    lesson_list(lengths)
