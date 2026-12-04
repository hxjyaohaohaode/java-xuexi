import importlib.util
from pathlib import Path
import unittest

spec=importlib.util.spec_from_file_location('free_gateway',Path(__file__).with_name('openrouter_gateway.py'))
gateway=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)

class FreeRoutingTest(unittest.TestCase):
    def test_price_modality_and_variant_must_all_match(self):
        def model(name,price='0',output=('text',)):
            return {'id':name,'pricing':{'prompt':price,'completion':price},'architecture':{'output_modalities':list(output)}}
        values=[model('free:free'),model('paid:free','0.1'),model('media:free',output=('audio',)),model('unpriced:free'),model('no-free-suffix')]
        values[3]['pricing']={}
        self.assertEqual(('free:free',),gateway.free_models({'data':values},tuple(v['id'] for v in values)))
    def test_arbitrary_or_paid_model_is_rejected_before_network(self):
        service=gateway.Gateway(['sk-or-fixture-never-a-real-secret'],'x'*32)
        service.models=('selected:free',)
        self.assertEqual(400,service.complete({'model':'paid/model','messages':[]},'fixture')[0])
        self.assertEqual(0,service.completed)
    def test_concurrent_request_never_raises_free_tier_concurrency(self):
        service=gateway.Gateway(['sk-or-fixture-never-a-real-secret'],'x'*32)
        service.models=('selected:free',)
        service.slots.acquire()
        self.assertEqual(429,service.complete({'model':'typeforge/free-teaching','messages':[]},'fixture')[0])
        service.slots.release()

if __name__=='__main__':unittest.main()
